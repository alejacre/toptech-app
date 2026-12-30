/**
 * Bounds of the account details a user edits (`users.updateProfile`): the
 * profile page and the `update_my_account` MCP tool send them, Convex enforces
 * them.
 */
export const ACCOUNT_LIMITS = {
  name: 120,
  phone: 40,
  /**
   * Gross annual salary, in the user's currency: the salary tool's bound
   * (`src/lib/validations/salary.ts`), since COP or CLP salaries run to the
   * hundreds of millions.
   */
  currentSalary: 1_000_000_000,
} as const;
