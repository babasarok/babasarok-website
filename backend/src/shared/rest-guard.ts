import type { ExecutionContext } from "@nestjs/common";

/**
 * True outside the GraphQL API: the Barion controller is mounted in the same
 * Nest app as the global GraphQL interceptors, which must not touch REST
 * requests (they carry no GraphQL info).
 */
export function isRestContext(context: ExecutionContext): boolean {
  return context.getType<"http" | "graphql">() !== "graphql";
}
