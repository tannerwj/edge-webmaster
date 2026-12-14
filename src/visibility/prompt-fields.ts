import { integer, textField } from "../sites/validate";
import { isRecord, OpError } from "../util";

export function promptFields(value: unknown) {
  const fields = typeof value === "string" ? { question: value } : value;
  if (!isRecord(fields)) throw new OpError("Each prompt needs a question.");
  return {
    question: textField(fields.question, "Question", 1000, true),
    topic: textField(fields.topic, "Topic", 150), language: textField(fields.language, "Language", 50),
    market: textField(fields.market, "Market", 120),
    intent: integer(fields.intent ?? 3, 1, 5, "Commercial intent"),
  };
}
