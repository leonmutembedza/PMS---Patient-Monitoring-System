use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;
use crate::models::{MedicationEvent, PatientSnapshot};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PatientInsightInput {
    pub clinical_context: InsightClinicalContext,
    pub question: String,
    pub history: Vec<InsightChatMessage>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InsightClinicalContext {
    department: String,
    admission_diagnosis: String,
    current_snapshot: PatientSnapshot,
    previous_score: i32,
    trend_direction: String,
    active_alerts: Vec<InsightAlert>,
    trajectory: Vec<PatientSnapshot>,
    medications: Vec<MedicationEvent>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InsightAlert {
    severity: String,
    title: String,
    explanation: String,
    timestamp_min: i32,
    acknowledged: bool,
    snoozed_until_min: Option<i32>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct InsightChatMessage {
    role: String,
    content: String,
}

impl PatientInsightInput {
    fn validate(&self) -> Result<(), String> {
        if self.question.trim().is_empty() || self.question.chars().count() > 1000 {
            return Err("Enter a question of 1,000 characters or fewer.".into());
        }
        if self.history.len() > 10
            || self.history.iter().any(|message| {
                !matches!(message.role.as_str(), "user" | "assistant")
                    || message.content.trim().is_empty()
                    || message.content.chars().count() > 2000
            })
        {
            return Err("The chat history is invalid. Start a new question and try again.".into());
        }
        let context = &self.clinical_context;
        if context.department.chars().count() > 80
            || context.admission_diagnosis.chars().count() > 1000
            || context.trajectory.len() > 1000
            || context.medications.len() > 500
            || context.active_alerts.len() > 100
            || context.active_alerts.iter().any(|alert| {
                alert.title.chars().count() > 300
                    || alert.explanation.chars().count() > 1000
                    || !matches!(alert.severity.as_str(), "CRITICAL" | "WARNING" | "ADVISORY")
            })
        {
            return Err("The patient clinical context is too large or contains invalid values.".into());
        }
        if !matches!(
            context.trend_direction.as_str(),
            "RAPID_DETERIORATING" | "DETERIORATING" | "STABLE" | "IMPROVING"
        ) {
            return Err("The patient trend value is not recognized.".into());
        }
        if context.current_snapshot.staleness_minutes < 0 {
            return Err("The observation age is invalid.".into());
        }
        if !matches!(context.department.as_str(), "ICU" | "ED" | "WARD" | "SURG" | "CARD" | "NEURO" | "OTHER" | "UNKNOWN") {
            return Err("The patient department value is not recognized.".into());
        }
        Ok(())
    }
}

fn provider_error(body: &Value) -> Option<String> {
    let error = body
        .get("error")
        .or_else(|| body.get("choices")?.as_array()?.first()?.get("error"))?;
    let code = error
        .get("code")
        .and_then(Value::as_i64)
        .map(|code| format!(" ({code})"))
        .unwrap_or_default();
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .map(|message| {
            message
                .chars()
                .filter(|ch| !ch.is_control())
                .take(220)
                .collect::<String>()
        })
        .filter(|message| !message.is_empty())
        .unwrap_or_else(|| "The provider could not complete this request.".to_string());
    Some(format!("OpenRouter error{code}: {message}"))
}

fn response_content(body: &Value) -> Option<String> {
    let message = body.get("choices")?.as_array()?.first()?.get("message")?;
    let content = message.get("content")?;
    if let Some(text) = content.as_str() {
        let text = text.trim();
        return (!text.is_empty()).then(|| text.to_string());
    }
    let blocks = content.as_array()?;
    let text = blocks
        .iter()
        .filter_map(|block| {
            block
                .as_str()
                .or_else(|| block.get("text").and_then(Value::as_str))
        })
        .collect::<Vec<_>>()
        .join("\n");
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

pub async fn generate_patient_insight(input: PatientInsightInput) -> Result<String, String> {
    input.validate()?;
    let api_key = std::env::var("OPENROUTER_API_KEY")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .ok_or("AI insights need an OpenRouter API key. Set OPENROUTER_API_KEY and restart PMS.")?;

    let data = serde_json::to_string(&input.clinical_context)
        .map_err(|_| "Could not prepare the patient clinical context.")?;
    let mut messages = vec![
        json!({
            "role": "system",
            "content": "Answer the user's question using the supplied patient clinical context and conversation. The context may include current and historical vital signs, labs, scores, contributing factors, department, admission diagnosis, active alerts, and medication events. Be specific and concise, compare trends over time when relevant, and distinguish recorded facts from uncertainty or missing data. Do not invent facts, diagnose, predict outcomes, triage, recommend treatment or escalation, or tell anyone what care to provide. If asked for something outside the supplied data, say what information is missing."
        }),
        json!({"role": "system", "content": format!("Patient clinical context (without direct identifiers or demographics): {data}")}),
    ];
    messages.extend(input.history.iter().map(|message| json!({
        "role": message.role,
        "content": message.content,
    })));
    messages.push(json!({"role": "user", "content": &input.question}));
    let request = json!({
        "model": "nvidia/nemotron-3-ultra-550b-a55b:free",
        "messages": messages,
        "temperature": 0.1,
        "max_tokens": 650,
        "stream": false
    });

    let response = Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "Could not initialize the AI request.")?
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(api_key)
        .json(&request)
        .send()
        .await
        .map_err(|_| "Could not reach OpenRouter. Check your connection and try again.")?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|_| "Could not read the OpenRouter response.")?;
    if !status.is_success() {
        return Err(format!(
            "OpenRouter returned HTTP {status}. Check the API key and free-model limits."
        ));
    }
    let body: Value = serde_json::from_str(&body)
        .map_err(|_| "OpenRouter returned a non-JSON response (HTTP success).".to_string())?;
    if let Some(error) = provider_error(&body) {
        return Err(error);
    }

    let content =
        response_content(&body).ok_or("OpenRouter returned no insight. Please try again.")?;
    Ok(content)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input_json() -> serde_json::Value {
        json!({
            "clinicalContext": {
                "department": "ICU",
                "admissionDiagnosis": "Pneumonia",
                "currentSnapshot": {
                    "time_offset_min": 60,
                    "vitals": {
                        "heart_rate": 82.0, "resp_rate": 16.0, "systolic_bp": 120.0,
                        "diastolic_bp": 78.0, "mean_arterial_pressure": 92.0,
                        "spo2": 97.0, "temp_c": 37.0, "on_supplemental_o2": false,
                        "consciousness": "ALERT"
                    },
                    "labs": {"lactate": 1.2, "wbc": 7.0, "creatinine": 0.9, "platelets": 220.0, "bilirubin": 0.8, "ph": 7.4},
                    "news2": {
                        "total": 1, "hr_score": 0, "rr_score": 0, "sbp_score": 0,
                        "spo2_score": 0, "temp_score": 0, "o2_score": 0,
                        "consciousness_score": 0, "risk_tier": "LOW"
                    },
                    "sofa_est": 1,
                    "confidence": "HIGH",
                    "staleness_minutes": 5,
                    "contributing_factors": []
                },
                "previousScore": 1,
                "trendDirection": "STABLE",
                "activeAlerts": [],
                "trajectory": [],
                "medications": []
            },
            "question": "What changed in the NEWS2 score?",
            "history": []
        })
    }

    #[test]
    fn insight_input_rejects_patient_identifiers_and_free_text_fields() {
        let mut payload = input_json();
        payload["name"] = json!("Synthetic Name");
        payload["id"] = json!("patient-123");
        payload["clinicalContext"]["name"] = json!("Synthetic Name");
        assert!(serde_json::from_value::<PatientInsightInput>(payload).is_err());
    }

    #[test]
    fn insight_input_accepts_only_known_trend_values() {
        let mut payload = input_json();
        payload["clinicalContext"]["trendDirection"] = json!("unknown patient note");
        let input: PatientInsightInput = serde_json::from_value(payload).unwrap();
        assert!(input.validate().is_err());
    }

    #[test]
    fn reads_openrouter_errors_returned_in_success_response_bodies() {
        let body = json!({
            "error": {"code": 429, "message": "Free model rate limit reached"}
        });
        assert_eq!(
            provider_error(&body).as_deref(),
            Some("OpenRouter error (429): Free model rate limit reached")
        );
        assert_eq!(response_content(&body), None);
    }

    #[test]
    fn reads_choice_level_provider_errors() {
        let body = json!({
            "choices": [{
                "error": {"code": 503, "message": "Provider temporarily unavailable"},
                "finish_reason": "error"
            }]
        });
        assert_eq!(
            provider_error(&body).as_deref(),
            Some("OpenRouter error (503): Provider temporarily unavailable")
        );
    }

    #[test]
    fn reads_string_and_text_block_completion_content() {
        let string_body = json!({"choices": [{"message": {"content": "Summary"}}]});
        let block_body = json!({"choices": [{"message": {"content": [
            {"type": "text", "text": "Observed data"},
            {"type": "text", "text": "Data limitations"}
        ]}}]});
        assert_eq!(response_content(&string_body).as_deref(), Some("Summary"));
        assert_eq!(
            response_content(&block_body).as_deref(),
            Some("Observed data\nData limitations")
        );
    }
}
