import {
  type ConfigService,
  type RequestContext,
  type RequestContextService,
  type TransactionalConnection,
  User,
} from "@vendure/core";
import { SUPER_ADMIN_ROLE_CODE } from "@vendure/common/lib/shared-constants";
import { IsNull } from "typeorm";

export interface SystemContextServices {
  connection: TransactionalConnection;
  requestContextService: RequestContextService;
  configService: ConfigService;
}

/** The superadmin's admin context in the default channel, where products
 * are created (ADR 0025), for background work regardless of who triggered it
 * (the sync's jobs, event listeners). */
export async function superadminContext(services: SystemContextServices): Promise<RequestContext> {
  const identifier = services.configService.authOptions.superadminCredentials.identifier;
  const userRepo = services.connection.rawConnection.getRepository(User);
  const superAdmin =
    (await userRepo.findOne({
      where: { identifier, deletedAt: IsNull() },
      relations: { roles: { channels: true } },
    })) ??
    (await userRepo.findOne({
      where: { deletedAt: IsNull(), roles: { code: SUPER_ADMIN_ROLE_CODE } },
      relations: { roles: { channels: true } },
    }));

  if (superAdmin === null) {
    throw new Error(`Vendure's SuperAdmin account could not be found: ${identifier}`);
  }

  return services.requestContextService.create({
    apiType: "admin",
    user: superAdmin,
  });
}
