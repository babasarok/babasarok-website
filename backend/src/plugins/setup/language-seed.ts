import { Logger } from "@vendure/core";
import type { Channel, ChannelService, RequestContext } from "@vendure/core";
import { VENDURE_LANGUAGE_CODES } from "../../language-codes";
import { LANGUAGES } from "../../shared/languages";

/**
 * Offers every buyer language on the default channel, so the dashboard's
 * content-language picker lists them. Additive: a language the owner enabled
 * by hand stays.
 */
export async function seedDefaultChannelLanguages(
  ctx: RequestContext,
  defaultChannel: Channel,
  channelService: ChannelService
): Promise<void> {
  const missing = LANGUAGES.map((language) => VENDURE_LANGUAGE_CODES[language]).filter(
    (code) => !defaultChannel.availableLanguageCodes.includes(code)
  );

  if (missing.length === 0) {
    return;
  }

  await channelService.update(ctx, {
    id: defaultChannel.id,
    availableLanguageCodes: [...defaultChannel.availableLanguageCodes, ...missing],
  });
  Logger.info(
    `Enabled languages on the default channel: ${missing.join(", ")}`,
    "ChannelSetupPlugin"
  );
}
