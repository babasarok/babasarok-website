<script lang="ts">
  import Icon from "@iconify/svelte";
  import Button from "@/components/ui/ActionButton.svelte";
  import Tooltip from "@/components/ui/Tooltip.svelte";
  import TextInput from "@/components/ui/TextInput.svelte";
  import { slide } from "svelte/transition";
  import Color from "@/components/ui/Color.svelte";
  import Switch from "@/components/ui/Switch.svelte";
  import ConfiguratorMaterialField from "./ConfiguratorMaterialField.svelte";
  import type { ConfiguratorThreadColor } from "@/lib/configurator/types";
  import type {
    FieldError,
    ConfiguratorItem,
    StringValueField,
  } from "@/lib/configurator/item.svelte";
  import { isFieldVisible } from "@/lib/configurator/field";
  import { randomUUID } from "@/lib/uuid";
  import type { i18n as I18n } from "i18next";
  import I18nGate from "@/components/ui/I18nGate.svelte";
  import type { Locale } from "@/lib/i18n";
  import { surcharge } from "@/lib/basket/money";

  interface Props {
    locale: Locale;
    product: ConfiguratorItem;
    threadColors: ConfiguratorThreadColor[];
    /** The storefront currency the fields' prices are denominated in. */
    currencyCode: string;
    onChange?: ((product: ConfiguratorItem) => void) | undefined;
  }

  const { locale, product, threadColors, currencyCode, onChange }: Props = $props();

  function errorText(i18n: I18n, error: FieldError): string {
    if (error.kind === "colorCount") {
      return i18n.t("fieldErrors.colorCount", { count: error.count });
    }

    return i18n.t(`fieldErrors.${error.kind}`);
  }
</script>

<I18nGate {locale}>
  {#snippet children(i18n: I18n)}
    {#snippet Input(field: StringValueField)}
      {#if field.type === "input" || field.value?.is_custom}
        {@const id = randomUUID()}
        <TextInput
          type="text"
          value={field.value?.value ?? ""}
          list={field.type === "input" && field.items ? id : undefined}
          placeholder={field.placeholder ?? undefined}
          oninput={(e) => {
            if (!(e.target instanceof HTMLInputElement)) {
              return;
            }

            const result = product;
            const fieldToUpdate = result.fields.find((f) => f.name === field.name);
            if (fieldToUpdate) {
              fieldToUpdate.value = {
                value: e.target.value,
                is_custom: field.value?.is_custom || false,
              };
              onChange?.(result);
            }
          }}
        />
        {#if field.type === "input" && field.items}
          {@const items = field.items.filter((item) => item != null)}
          <datalist {id}>
            {#each items as item (item.label)}
              <option value={item.value}>{item.label}</option>
            {/each}
          </datalist>
        {/if}
      {/if}
    {/snippet}

    {#snippet priceTag(price: number | undefined | null)}
      {#if price}
        <span class="text-xs font-medium whitespace-nowrap opacity-70"
          >{surcharge(price, currencyCode, locale)}</span
        >
      {/if}
    {/snippet}

    <!-- Generic fields -->
    <div class="flex flex-col">
      {#each product.fields as field (field.name)}
        {#if isFieldVisible(field, product.fields)}
          <div class="flex flex-col gap-1 mt-2 first:mt-0" transition:slide>
            <p class="text-sm text-brown-500 inline-flex items-center gap-1">
              {field.label || field.name}
              {#if field.tooltip}
                <Tooltip contentProps={{ class: "inline-block" }}>
                  {#snippet content()}
                    {field.tooltip}
                  {/snippet}
                  <Icon
                    icon="material-symbols:question-mark-rounded"
                    class="rounded-full bg-accent text-white p-0.5 text-sm leading-none"
                  />
                </Tooltip>
              {/if}
            </p>
            <div class="flex gap-1 flex-wrap">
              {#if field.type === "radio"}
                {@const items = field.items?.filter((item) => item != null)}
                {#each items as item (item.label)}
                  {@const selected = field.value?.value === item.value}
                  {#snippet button(hasTooltip: boolean)}
                    <Button
                      type="button"
                      class="flex items-center gap-0.5"
                      {selected}
                      onclick={() => {
                        const result = product;
                        const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                        if (fieldToUpdate) {
                          fieldToUpdate.value = {
                            value: item.value,
                            is_custom: false,
                          };
                          onChange?.(result);
                        }
                      }}
                    >
                      {item.label || item.value}
                      {@render priceTag(item.price)}
                      {#if hasTooltip}
                        <Icon icon="material-symbols:question-mark-rounded" class="text-xs" />
                      {/if}
                    </Button>
                  {/snippet}
                  {#if item.tooltip}
                    <Tooltip contentProps={{ class: "inline-block" }}>
                      {#snippet content()}
                        {item.tooltip}
                      {/snippet}
                      {@render button(true)}
                    </Tooltip>
                  {:else}
                    {@render button(false)}
                  {/if}
                {/each}
                {#if field.allow_custom_value}
                  <div transition:slide>
                    <Button
                      type="button"
                      selected={field.value?.is_custom ?? false}
                      onclick={() => {
                        const result = product;
                        const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                        if (fieldToUpdate) {
                          fieldToUpdate.value = {
                            value: "",
                            is_custom: true,
                          };
                          onChange?.(result);
                        }
                      }}
                    >
                      Egyedi
                    </Button>
                  </div>
                {/if}
                {@render Input(field)}
              {:else if field.type === "select"}
                {@const items = field.items?.filter((item) => item != null)}
                <select
                  value={field.value?.value}
                  onchange={(e) => {
                    if (!(e.target instanceof HTMLSelectElement)) {
                      return;
                    }

                    const result = product;
                    const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                    if (fieldToUpdate) {
                      fieldToUpdate.value = {
                        value: e.target.value,
                        is_custom: false,
                      };
                      onChange?.(result);
                    }
                  }}
                >
                  <option value="" disabled selected
                    >{field.placeholder || i18n.t("basket.selectOption")}</option
                  >
                  {#each items as item (item.label)}
                    <option value={item.value}>
                      {item.label || item.value}{item.price
                        ? ` (${surcharge(item.price, currencyCode, locale)})`
                        : ""}
                    </option>
                  {/each}
                </select>
              {:else if field.type === "input"}
                {@render Input(field)}
              {:else if field.type === "color"}
                {@const items = field.items?.filter((item) => item != null)}
                <div class="flex gap-1 flex-wrap">
                  {#each items as item (item.label)}
                    {@const selected = field.value?.value === item.value}
                    <Color
                      color={{
                        color_id: item.value,
                        hex: item.value,
                        label: item.price
                          ? `${item.label ?? item.value} (${surcharge(item.price, currencyCode, locale)})`
                          : (item.label ?? undefined),
                      }}
                      {selected}
                      onclick={(color_id) => {
                        const result = product;
                        const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                        if (fieldToUpdate) {
                          fieldToUpdate.value = {
                            value: color_id,
                            is_custom: false,
                          };
                          onChange?.(result);
                        }
                      }}
                    />
                  {/each}
                  {#if field.allow_custom_value}
                    <div transition:slide>
                      <Button
                        type="button"
                        selected={field.value?.is_custom ?? false}
                        onclick={() => {
                          const result = product;
                          const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                          if (fieldToUpdate) {
                            fieldToUpdate.value = {
                              value: "",
                              is_custom: true,
                            };
                            onChange?.(result);
                          }
                        }}
                      >
                        Egyedi
                      </Button>
                    </div>
                  {/if}
                </div>
                {@render Input(field)}
              {:else if field.type === "toggle"}
                <div class="flex items-center gap-2">
                  <Switch
                    checked={field.value?.value ?? false}
                    onchange={(e) => {
                      if (!(e.target instanceof HTMLInputElement)) {
                        return;
                      }

                      const result = product;
                      const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                      if (fieldToUpdate) {
                        fieldToUpdate.value = {
                          value: e.target.checked,
                        };
                        onChange?.(result);
                      }
                    }}
                  />
                  {@render priceTag(field.price)}
                </div>
              {:else if field.type === "embroidery"}
                <div class="flex flex-col gap-2">
                  <div class="flex items-center gap-2">
                    <Switch
                      checked={field.value?.enabled ?? false}
                      onchange={(e) => {
                        if (!(e.target instanceof HTMLInputElement)) {
                          return;
                        }

                        const result = product;
                        const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                        if (fieldToUpdate?.type === "embroidery") {
                          fieldToUpdate.value = {
                            enabled: e.target.checked,
                            text: field.value?.text ?? { value: "" },
                            color: field.value?.color ?? { color: "" },
                          };
                          onChange?.(result);
                        }
                      }}
                    />
                    {#if field.price}
                      <span class="text-xs font-medium whitespace-nowrap text-sand-700">
                        {surcharge(field.price, currencyCode, locale)}{field.price_unit === "word"
                          ? i18n.t("basket.perWord")
                          : ""}
                      </span>
                    {/if}
                  </div>
                  {#if field.value?.enabled}
                    {@const embroideryValue = field.value}
                    <div class="flex flex-col gap-2" transition:slide>
                      <div class="flex flex-col gap-1">
                        <p class="text-sm text-brown-500">{i18n.t("basket.text")}</p>
                        <TextInput
                          type="text"
                          value={embroideryValue.text.value}
                          placeholder={field.placeholder ?? undefined}
                          oninput={(e) => {
                            if (!(e.target instanceof HTMLInputElement)) {
                              return;
                            }

                            const result = product;
                            const fieldToUpdate = result.fields.find((f) => f.name === field.name);
                            if (fieldToUpdate?.type === "embroidery") {
                              fieldToUpdate.value = {
                                enabled: true,
                                text: { ...embroideryValue.text, value: e.target.value },
                                color: embroideryValue.color,
                              };
                              onChange?.(result);
                            }
                          }}
                        />
                        {#if embroideryValue.text.error}
                          <p class="text-sm text-red-500">
                            {errorText(i18n, embroideryValue.text.error)}
                          </p>
                        {/if}
                      </div>
                      <div class="flex flex-col gap-1">
                        <p class="text-sm text-brown-500">{i18n.t("basket.threadColor")}</p>
                        <div class="flex gap-1 flex-wrap leading-0">
                          {#each threadColors as color (color.color_id)}
                            <Color
                              {color}
                              selected={embroideryValue.color.color === color.color_id}
                              onclick={(colorId) => {
                                const result = product;
                                const fieldToUpdate = result.fields.find(
                                  (f) => f.name === field.name
                                );
                                if (fieldToUpdate?.type === "embroidery") {
                                  fieldToUpdate.value = {
                                    enabled: true,
                                    text: embroideryValue.text,
                                    color: { color: colorId },
                                  };
                                  onChange?.(result);
                                }
                              }}
                            />
                          {/each}
                        </div>
                        {#if embroideryValue.color.error}
                          <p class="text-sm text-red-500">
                            {errorText(i18n, embroideryValue.color.error)}
                          </p>
                        {/if}
                      </div>
                    </div>
                  {/if}
                </div>
              {:else}
                <ConfiguratorMaterialField {product} {field} {onChange} {locale} {currencyCode} />
              {/if}
            </div>
            {#if field.value?.error}
              <p class="text-sm text-red-500">{errorText(i18n, field.value.error)}</p>
            {/if}
          </div>
        {/if}
      {/each}
    </div>
  {/snippet}
</I18nGate>
