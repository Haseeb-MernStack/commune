/**
 * What has to be true before confirmed email addresses can be required. Requiring them without a
 * way to deliver the emails would lock everyone out, so the API refuses to start in production
 * instead of failing quietly for each new person.
 */
export function emailRequirementProblems(config: {
  RESEND_API_KEY?: string | undefined;
  EMAIL_FROM: string;
}): string[] {
  const problems: string[] = [];
  if (!config.RESEND_API_KEY) problems.push("RESEND_API_KEY is not set");
  if (config.EMAIL_FROM.includes("resend.dev")) {
    problems.push(
      "EMAIL_FROM is still Resend's test sender, which only delivers to your own address",
    );
  }
  return problems;
}
