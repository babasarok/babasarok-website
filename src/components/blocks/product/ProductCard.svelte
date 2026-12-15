<script lang="ts">
  import type { SlimImage } from "@/lib/vendure/imageUrl";

  interface Props {
    href: string;
    title: string;
    category?: string | undefined | null;
    /** A readiness note under the title, e.g. a ready-made product's stock. */
    badge?: string | undefined;
    saleBadge?: string | undefined;
    image?: SlimImage | undefined | null;
  }

  let { href, title, category, badge, saleBadge, image }: Props = $props();
</script>

<a
  {href}
  class="group flex h-full w-full flex-col items-center sm:items-start"
  data-pagefind-ignore
>
  {#if image}
    <div class="relative w-full">
      <img
        src={image.src}
        srcset={image.srcSet.attribute || undefined}
        {...image.attributes}
        alt={title}
        class="aspect-square w-full rounded-[20px] object-cover transition-all duration-300 group-hover:shadow-[0_20px_40px_0_rgba(0,0,0,0.12)]"
      />
      {#if saleBadge}
        <span
          class="absolute right-3 top-3 rounded-full bg-success-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm"
        >
          {saleBadge}
        </span>
      {/if}
    </div>
  {/if}
  {#if category}
    <span class="text-body mt-3.5 block text-sm leading-none">{category}</span>
  {/if}
  <h3
    class="text-h5 text-dark mt-1.5 text-center leading-tight group-hover:text-sand-300 sm:text-start"
  >
    {title}
  </h3>
  {#if badge}
    <span class="text-body mt-1 block text-xs text-sand-700">{badge}</span>
  {/if}
</a>
