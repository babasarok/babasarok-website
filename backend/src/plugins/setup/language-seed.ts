import { Logger } from "@vendure/core";
import type { Channel, ChannelService, RequestContext } from "@vendure/core";
import { VENDURE_LANGUAGE_CODES } from "../../language-codes";
import { LANGUAGES } from "../../shared/languages";

/**
 * Offers every buyer language on the channel, so the dashboard's
 * content-language picker lists them there. Additive: a language the owner
 * enabled by hand stays.
 */
export async function seedChannelLanguages(
  ctx: RequestContext,
  channel: Channel,
  channelService: ChannelService
): Promise<void> {
  const missing = LANGUAGES.map((language) => VENDURE_LANGUAGE_CODES[language]).filter(
    (code) => !channel.availableLanguageCodes.includes(code)
  );

  if (missing.length === 0) {
    return;
  }

  await channelService.update(ctx, {
    id: channel.id,
    availableLanguageCodes: [...channel.availableLanguageCodes, ...missing],
  });
  Logger.info(
    `Enabled languages on the ${channel.code} channel: ${missing.join(", ")}`,
    "ChannelSetupPlugin"
  );
}
