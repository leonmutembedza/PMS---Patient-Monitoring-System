export function getRiskLevel(score: number) {
  if (score >= 7) return "high";
  if (score >= 5) return "watch";
  if (score >= 1) return "low";
  return "stable";
}

export function getRiskLabel(score: number) {
  const level = getRiskLevel(score);
  return level === "high" ? "High risk" : level === "watch" ? "Watch list" : level === "low" ? "Low risk" : "Stable";
}

export function formatSimulationTime(minute: number) {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}`;
}

