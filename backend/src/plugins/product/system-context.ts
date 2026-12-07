import {
  type ConfigService,
  type RequestContext,
  type RequestContextService,
  type TransactionalConnection,
  User,
} from "@vendure/core";

import { STOREFRONTS } from "../../shared/storefront";

export interface SystemContextServices {
  connection: TransactionalConnection;
  requestContextService: RequestContextService;
  configService: ConfigService;
}

/** The superadmin's admin context in the catalog's home channel (HU, where
 * products are born — ADR 0025) for background work regardless of who
 * triggered it (the sync's jobs, event listeners). */
export async function superadminContext(services: SystemContextServices): Promise<RequestContext> {
  const identifier = services.configService.authOptions.superadminCredentials.identifier;
  const superAdmin = await services.connection.rawConnection.getRepository(User).findOne({
    where: { identifier },
    relations: { roles: { channels: true } },
  });

  if (superAdmin === null) {
    throw new Error(`Vendure's SuperAdmin account could not be found: ${identifier}`);
  }

  return services.requestContextService.create({
    apiType: "admin",
    channelOrToken: STOREFRONTS.hu.channel.token,
    user: superAdmin,
  });
}
