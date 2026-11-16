import { describe, it, expect } from "vitest";
import {
  interpolateVariables,
  extractVariableReferences,
  isValidVariableName,
} from "./variables";

describe("Flow Variables & Dynamic Interpolator (FLOW-02)", () => {
  it("interpolates flow variables and contact fields", () => {
    const template = "Hello {{contact.name}}, your code is {{flow.otp_code}} and status is {{status}}.";
    const context = {
      vars: { otp_code: "123456", status: "active" },
      contact: { name: "Alice Smith" },
    };

    const result = interpolateVariables(template, context);
    expect(result).toBe("Hello Alice Smith, your code is 123456 and status is active.");
  });

  it("interpolates contact custom fields", () => {
    const template = "Tier: {{contact.custom_fields.tier}}";
    const context = {
      contact: { custom_fields: { tier: "Platinum" } },
    };

    const result = interpolateVariables(template, context);
    expect(result).toBe("Tier: Platinum");
  });

  it("handles system variables like {{sys.channel}}", () => {
    const template = "Channel: {{sys.channel}}";
    const context = {
      sys: { channel: "whatsapp" },
    };

    const result = interpolateVariables(template, context);
    expect(result).toBe("Channel: whatsapp");
  });

  it("replaces missing variables with empty strings", () => {
    const template = "Hello {{missing_var}}!";
    const result = interpolateVariables(template, {});
    expect(result).toBe("Hello !");
  });

  it("extracts unique variable references", () => {
    const template = "Hi {{contact.name}}, your order {{flow.order_id}} has shipped to {{contact.name}}.";
    const extracted = extractVariableReferences(template);
    expect(extracted).toEqual(["contact.name", "flow.order_id"]);
  });

  it("validates variable names", () => {
    expect(isValidVariableName("user_email")).toBe(true);
    expect(isValidVariableName("_score")).toBe(true);
    expect(isValidVariableName("123invalid")).toBe(false);
    expect(isValidVariableName("invalid-hyphen")).toBe(false);
    expect(isValidVariableName("invalid space")).toBe(false);
  });
});

