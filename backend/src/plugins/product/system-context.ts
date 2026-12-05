import {
  type ChannelService,
  type ConfigService,
  type RequestContext,
  type RequestContextService,
  type TransactionalConnection,
  User,
} from "@vendure/core";

export interface SystemContextServices {
  connection: TransactionalConnection;
  channelService: ChannelService;
  requestContextService: RequestContextService;
  configService: ConfigService;
}

/** The superadmin's admin context for background work that must act on every
 * channel regardless of who triggered it (the sync's jobs, event listeners). */
export async function superadminContext(services: SystemContextServices): Promise<RequestContext> {
  const defaultChannel = await services.channelService.getDefaultChannel();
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
    channelOrToken: defaultChannel,
    user: superAdmin,
  });
}
