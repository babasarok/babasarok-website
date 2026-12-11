/**
 * Seam: Vendure's boot-time InitializerService vs. persisted plugin data.
 *
 * A maintenance or migration script that boots Vendure without the full plugin
 * set (e.g. without GlsPlugin or DashboardPlugin) must not silently strip
 * plugin-registered permissions from stored roles or overwrite
 * ShippingMethod.fulfillmentHandlerCode back to manual-fulfillment.
 */
import { describe, expect, it } from "vitest";
import {
  bootstrapWorker,
  defaultConfig,
  mergeConfig,
  NoopLogger,
  Role,
  ShippingMethod,
  TransactionalConnection,
  User,
} from "@vendure/core";
import { z } from "zod";
import { config as appConfig } from "../dist/vendure-config";
import { run, startServer } from "./harness";

const GLS_SHIPPING_METHOD_CODES = [
  "gls-elore-utalas",
  "gls-utanvet",
  "gls-sk-home",
  "gls-csomagpont",
] as const;

const CREATE_ROLE = `
  mutation CreateRole($input: CreateRoleInput!) {
    createRole(input: $input) {
      id
      code
      permissions
    }
  }
`;

const CreateRoleResponse = z.object({
  createRole: z.object({
    id: z.string(),
    code: z.string(),
    permissions: z.array(z.string()),
  }),
});

describe("boot without plugins", () => {
  it("leaves plugin role permissions and GLS fulfillment handlers untouched", async () => {
    const server = await startServer();

    const { createRole: customRole } = await run(
      server.supersetAdmin,
      CREATE_ROLE,
      {
        input: {
          code: "owner-test",
          description: "Owner test role",
          permissions: ["ReadOrder", "ReadDashboardGlobalViews"],
        },
      },
      CreateRoleResponse
    );

    expect(customRole.permissions).toContain("ReadDashboardGlobalViews");

    await server.stop();

    const minimalConfig = mergeConfig(defaultConfig, {
      apiOptions: {
        port: appConfig.apiOptions.port,
      },
      authOptions: {
        ...appConfig.authOptions,
        superadminCredentials: {
          identifier: "stray@babasarok.local",
          password: "superadmin-fallback",
        },
      },
      dbConnectionOptions: {
        ...appConfig.dbConnectionOptions,
        logging: false,
      },
      customFields: appConfig.customFields,
      logger: new NoopLogger(),
      plugins: [],
    });

    const worker = await bootstrapWorker(minimalConfig);

    try {
      const connection = worker.app.get(TransactionalConnection).rawConnection;
      const shippingMethods = await connection.getRepository(ShippingMethod).find();
      const byCode = new Map(shippingMethods.map((m) => [m.code, m.fulfillmentHandlerCode]));

      for (const code of GLS_SHIPPING_METHOD_CODES) {
        expect(byCode.get(code), `shipping method ${code}`).toBe("gls");
      }

      const superAdminRole = await connection
        .getRepository(Role)
        .findOne({ where: { code: "__super_admin_role__" } });

      expect(superAdminRole?.permissions).toContain("ReadDashboardGlobalViews");
      expect(superAdminRole?.permissions).toContain("WriteDashboardGlobalViews");

      const savedCustomRole = await connection
        .getRepository(Role)
        .findOne({ where: { code: customRole.code } });

      expect(savedCustomRole?.permissions).toContain("ReadDashboardGlobalViews");

      const straySuperAdmin = await connection
        .getRepository(User)
        .findOne({ where: { identifier: "stray@babasarok.local" } });

      expect(straySuperAdmin).toBeNull();
    } finally {
      await worker.app.close();
    }
  });
});
