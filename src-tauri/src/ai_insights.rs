use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;
use keyring::Entry;
use crate::models::{MedicationEvent, PatientSnapshot};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PatientInsightInput {
    pub clinical_context: InsightClinicalContext,
    pub question: String,
    pub history: Vec<InsightChatMessage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    pub provider: String,
    pub model: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRouterModel {
    pub id: String,
    pub name: String,
}

fn stored_api_key(provider: &str) -> Result<Option<String>, String> {
    let entry = Entry::new("pms-ai-provider", provider)
        .map_err(|_| "PMS could not initialize the system credential store.".to_string())?;
    match entry.get_password() {
        Ok(api_key) => Ok(Some(api_key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(keyring::Error::NoStorageAccess(_)) => Err("PMS cannot access the system credential store. Unlock or enable the OS credential store, then save the API key again.".into()),
        Err(_) => Err("PMS could not read the API key from the system credential store.".into()),
    }
}

fn saved_api_key(provider: &str) -> Result<String, String> {
    stored_api_key(provider)?.ok_or_else(|| "No API key is saved for this provider. Add it in AI settings.".into())
}

pub fn save_api_key(provider: String, api_key: String) -> Result<(), String> {
    if !matches!(provider.as_str(), "openrouter" | "openai" | "anthropic" | "deepseek") { return Err("Choose a supported AI provider.".into()); }
    let api_key = api_key.trim();
    if api_key.is_empty() || api_key.len() > 512 || api_key.chars().any(char::is_control) {
        return Err("Enter a valid API key.".into());
    }
    Entry::new("pms-ai-provider", &provider)
        .map_err(|_| "Could not access the system credential store.".to_string())?
        .set_password(api_key)
        .map_err(|_| "Could not save the API key to the system credential store.".to_string())
}

pub fn clear_api_key(provider: String) -> Result<(), String> {
    if !matches!(provider.as_str(), "openrouter" | "openai" | "anthropic" | "deepseek") { return Err("Choose a supported AI provider.".into()); }
    let entry = Entry::new("pms-ai-provider", &provider)
        .map_err(|_| "Could not access the system credential store.".to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Could not remove the saved API key.".into()),
    }
}

pub fn has_api_key(provider: String) -> Result<bool, String> { Ok(stored_api_key(&provider)?.is_some()) }

pub async fn list_openrouter_models() -> Result<Vec<OpenRouterModel>, String> {
    let client = Client::builder().timeout(Duration::from_secs(20)).build()
        .map_err(|_| "Could not initialize the OpenRouter model request.".to_string())?;
    let response = client.get("https://openrouter.ai/api/v1/models").send().await
        .map_err(|_| "Could not load models from OpenRouter. Check your connection.".to_string())?;
    if !response.status().is_success() { return Err(format!("OpenRouter model list returned HTTP {}.", response.status())); }
    let body: Value = response.json().await.map_err(|_| "OpenRouter returned an unreadable model list.".to_string())?;
    let models = body.get("data").and_then(Value::as_array).ok_or("OpenRouter returned an invalid model list.")?;
    Ok(models.iter().filter_map(|model| Some(OpenRouterModel {
        id: model.get("id")?.as_str()?.to_string(),
        name: model.get("name").and_then(Value::as_str).or_else(|| model.get("id").and_then(Value::as_str)).unwrap_or("Unknown model").to_string(),
    })).collect())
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

fn provider_error(body: &Value, provider: &str) -> Option<String> {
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
    Some(format!("{provider} error{code}: {message}"))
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

pub async fn generate_patient_insight(input: PatientInsightInput, config: AiProviderConfig) -> Result<String, String> {
    input.validate()?;
    let provider = config.provider.to_lowercase();
    let model = config.model.trim();
    if !matches!(provider.as_str(), "openrouter" | "openai" | "anthropic" | "deepseek") || model.is_empty() || model.len() > 200 {
        return Err("Choose a supported AI provider and model in Settings.".into());
    }
    let api_key = saved_api_key(&provider)?;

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
    let provider_label = match provider.as_str() { "openai" => "OpenAI", "anthropic" => "Anthropic", "deepseek" => "DeepSeek", _ => "OpenRouter" };
    let (url, request) = match provider.as_str() {
        "anthropic" => {
            let system = messages.iter().filter(|message| message["role"] == "system").filter_map(|message| message["content"].as_str()).collect::<Vec<_>>().join("\n\n");
            let chat_messages = messages.into_iter().filter(|message| message["role"] != "system").collect::<Vec<_>>();
            ("https://api.anthropic.com/v1/messages", json!({"model": model, "system": system, "messages": chat_messages, "temperature": 0.1, "max_tokens": 650}))
        }
        "openai" => ("https://api.openai.com/v1/chat/completions", json!({"model": model, "messages": messages, "temperature": 0.1, "max_tokens": 650})),
        "deepseek" => ("https://api.deepseek.com/chat/completions", json!({"model": model, "messages": messages, "temperature": 0.1, "max_tokens": 650})),
        _ => ("https://openrouter.ai/api/v1/chat/completions", json!({"model": model, "messages": messages, "temperature": 0.1, "max_tokens": 650})),
    };

    let client = Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "Could not initialize the AI request.")?;
    let mut request_builder = client.post(url);
    request_builder = if provider == "anthropic" {
        request_builder.header("x-api-key", &api_key).header("anthropic-version", "2023-06-01")
    } else { request_builder.bearer_auth(&api_key) };
    let response = request_builder.json(&request).send()
        .await
        .map_err(|_| format!("Could not reach {provider_label}. Check your connection and try again."))?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|_| format!("Could not read the {provider_label} response."))?;
    if !status.is_success() {
        return Err(format!(
            "{provider_label} returned HTTP {status}. Check the API key, selected model, and provider limits."
        ));
    }
    let body: Value = serde_json::from_str(&body)
        .map_err(|_| format!("{provider_label} returned a non-JSON response (HTTP success)."))?;
    if let Some(error) = provider_error(&body, provider_label) {
        return Err(error);
    }

    let content = if provider == "anthropic" {
        body.get("content").and_then(Value::as_array).map(|blocks| blocks.iter().filter_map(|block| block.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n")).filter(|text| !text.trim().is_empty())
    } else { response_content(&body) }.ok_or_else(|| format!("{provider_label} returned no insight. Please try again."))?;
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
            provider_error(&body, "OpenRouter").as_deref(),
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
            provider_error(&body, "OpenRouter").as_deref(),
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
