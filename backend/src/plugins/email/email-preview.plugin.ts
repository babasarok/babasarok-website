import { PluginCommonModule, VendurePlugin } from "@vendure/core";
import {
  EmailTemplatePreviewResolver,
  emailTemplatePreviewSchema,
} from "./email-template-preview.resolver";

@VendurePlugin({
  imports: [PluginCommonModule],
  adminApiExtensions: {
    schema: emailTemplatePreviewSchema,
    resolvers: [EmailTemplatePreviewResolver],
  },
  dashboard: "../../dashboard/email/email-preview.tsx",
})
export class EmailTemplatePreviewPlugin {}
