/**
 * Dashboard extension for the MaterialPlugin: a "Anyagok" section under the
 * catalog nav with a list and a detail/create page. Materials and their
 * colors are managed here (ADR 0009 — the catalog becomes Vendure-owned);
 * color images are picked from the dashboard's asset library.
 *
 * Type-checked by src/dashboard/tsconfig.json (`check:dashboard` runs it);
 * at build time the dashboard's vite pipeline bundles this file. The typed
 * graphql documents come from the backend's generated schema (src/gql).
 */
import { useEffect, useState, type ReactElement } from "react";
import type { AnyRoute } from "@tanstack/react-router";
import {
  ActionBarItem,
  Alert,
  AlertTitle,
  api,
  AssetPickerDialog,
  Button,
  defineDashboardExtension,
  DetailPageButton,
  Input,
  NEW_ENTITY_PATH,
  Page,
  PageActionBar,
  PageBlock,
  PageLayout,
  PageTitle,
  Textarea,
  useUserSettings,
} from "@vendure/dashboard";
import { graphql } from "@/gql";
import { errorCodeOf, ErrorNotice, rowKey } from "../shared";
import { DEFAULT_TEXT_LANGUAGE } from "../../shared/product-definition/index";

const materialsQuery = graphql(`
  query Materials {
    materials {
      id
      slug
      label
      thumbnail {
        preview
      }
      colors {
        id
        label
      }
    }
  }
`);

const materialQuery = graphql(`
  query Material($id: ID!) {
    material(id: $id) {
      id
      slug
      translations {
        languageCode
        label
        subtitle
        description
      }
      thumbnail {
        id
        name
        preview
      }
      colors {
        id
        translations {
          languageCode
          label
        }
        hex
        asset {
          id
          name
          preview
        }
      }
    }
  }
`);

const createMaterialMutation = graphql(`
  mutation CreateMaterial($input: MaterialInput!) {
    createMaterial(input: $input) {
      id
    }
  }
`);

const updateMaterialMutation = graphql(`
  mutation UpdateMaterial($id: ID!, $input: MaterialInput!) {
    updateMaterial(id: $id, input: $input) {
      id
    }
  }
`);

const deleteMaterialMutation = graphql(`
  mutation DeleteMaterial($id: ID!) {
    deleteMaterial(id: $id)
  }
`);

interface MaterialListRow {
  id: string;
  slug: string;
  label: string;
  thumbnailPreview: string | null;
  colorCount: number;
}

interface AssetRef {
  id: string;
  name: string;
  preview: string;
}

interface ColorRow {
  /** React key, independent of the (editable) color id. */
  key: string;
  colorId: string;
  labels: Record<string, string>;
  hex: string;
  asset: AssetRef | null;
}

interface MaterialTexts {
  label: string;
  subtitle: string;
  description: string;
}

const EMPTY_TEXTS: MaterialTexts = { label: "", subtitle: "", description: "" };

function textsFor(
  texts: Record<string, MaterialTexts>,
  language: string
): MaterialTexts | undefined {
  return Object.hasOwn(texts, language) ? texts[language] : undefined;
}

/** What the open asset picker writes into. */
type PickerTarget = { kind: "color"; key: string } | { kind: "thumbnail" };

// Extensions load for side effects only (the dashboard's virtual module
// dynamic-imports this file); the registration call must run on import.
defineDashboardExtension({
  routes: [
    {
      path: "/materials",
      component: () => <MaterialsListPage />,
      navMenuItem: { sectionId: "catalog", title: "Anyagok" },
    },
    {
      path: "/materials/$id",
      component: (route) => <MaterialDetailPage route={route} />,
    },
  ],
});

function MaterialsListPage(): ReactElement {
  const [materials, setMaterials] = useState<MaterialListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .query(materialsQuery, {})
      .then((result) => {
        setMaterials(
          result.materials.map((material) => ({
            id: material.id,
            slug: material.slug,
            label: material.label,
            thumbnailPreview: material.thumbnail?.preview ?? null,
            colorCount: material.colors.length,
          }))
        );
      })
      .catch((err: unknown) => {
        setError(String(err));
      });
  }, []);

  return (
    <Page pageId="material-list">
      <PageTitle>Anyagok</PageTitle>
      <PageActionBar>
        <ActionBarItem itemId="create-material">
          <DetailPageButton href="/materials/new" label="Új anyag" />
        </ActionBarItem>
      </PageActionBar>
      <PageLayout>
        <PageBlock column="main" blockId="material-list" title="Anyagok">
          {error !== null && <ErrorNotice message={error} />}
          {materials !== null && materials.length === 0 && <p>Még nincs egy anyag sem.</p>}
          {materials !== null && materials.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground border-b text-left">
                    <th className="py-2 pr-4 font-medium">Azonosító</th>
                    <th className="py-2 pr-4 font-medium">Név</th>
                    <th className="py-2 pr-4 font-medium">Kép</th>
                    <th className="py-2 pr-4 font-medium">Színek</th>
                  </tr>
                </thead>
                <tbody>
                  {materials.map((material) => (
                    <tr key={material.id} className="border-b">
                      <td className="py-2 pr-4 font-mono text-xs">{material.slug}</td>
                      <td className="py-2 pr-4">
                        <DetailPageButton
                          href={`/materials/${material.id}`}
                          label={material.label}
                        />
                      </td>
                      <td className="py-2 pr-4">
                        {material.thumbnailPreview !== null && (
                          <img
                            src={material.thumbnailPreview}
                            alt={material.label}
                            className="h-12 w-12 rounded border object-cover"
                          />
                        )}
                      </td>
                      <td className="py-2 pr-4">{material.colorCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageBlock>
      </PageLayout>
    </Page>
  );
}

function MaterialDetailPage({ route }: { route: AnyRoute }): ReactElement {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- the dashboard's extension contract passes an AnyRoute whose useParams() is untyped any (vendure's own detail-page.tsx reads params the same way); there is no typed alternative
  const materialId: string = route.useParams().id ?? "";
  const navigate = route.useNavigate();
  const creatingNew = materialId === "" || materialId === NEW_ENTITY_PATH;

  const language = useUserSettings().settings.contentLanguage;
  const [texts, setTexts] = useState<Record<string, MaterialTexts>>({});
  const [thumbnail, setThumbnail] = useState<AssetRef | null>(null);
  const [newId, setNewId] = useState("");
  const [slug, setSlug] = useState("");
  const [colors, setColors] = useState<ColorRow[]>([]);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (creatingNew || loadedId === materialId) {
      return;
    }

    setLoadedId(materialId);
    api
      .query(materialQuery, { id: materialId })
      .then((result) => {
        if (result.material === null) {
          setErrors([`Nincs anyag ezzel az azonosítóval: ${materialId}`]);
          return;
        }

        setTexts(
          Object.fromEntries(
            result.material.translations.map((translation) => [
              translation.languageCode,
              {
                label: translation.label,
                subtitle: translation.subtitle,
                description: translation.description,
              },
            ])
          )
        );
        setSlug(result.material.slug);
        setThumbnail(result.material.thumbnail);
        setColors(
          result.material.colors.map((color) => ({
            key: rowKey(),
            colorId: color.id,
            labels: Object.fromEntries(
              color.translations.map((translation) => [translation.languageCode, translation.label])
            ),
            hex: color.hex ?? "",
            asset: color.asset,
          }))
        );
      })
      .catch((err: unknown) => {
        setErrors([String(err)]);
      });
  }, [creatingNew, loadedId, materialId]);

  function addColor(): void {
    setColors((rows) => [
      ...rows,
      { key: rowKey(), colorId: "", labels: {}, hex: "", asset: null },
    ]);
  }

  function updateColor(key: string, patch: Partial<ColorRow>): void {
    setColors((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function patchTexts(patch: Partial<MaterialTexts>): void {
    setTexts((current) => ({
      ...current,
      [language]: { ...(textsFor(current, language) ?? EMPTY_TEXTS), ...patch },
    }));
  }

  function removeColor(key: string): void {
    setColors((rows) => rows.filter((row) => row.key !== key));
  }

  async function save(): Promise<void> {
    setErrors(null);
    setSaved(false);
    setPending(true);
    const input = {
      slug: creatingNew ? newId.trim() : slug,
      translations: Object.entries(texts)
        .map(([languageCode, text]) => ({
          languageCode,
          label: text.label.trim(),
          subtitle: text.subtitle.trim() || null,
          description: text.description.trim() || null,
        }))
        .filter((text) => text.label !== "" || text.subtitle !== null || text.description !== null),
      thumbnailAssetId: thumbnail?.id ?? null,
      colors: colors.map((row) => ({
        id: row.colorId.trim(),
        translations: Object.entries(row.labels)
          .map(([languageCode, label]) => ({ languageCode, label: label.trim() }))
          .filter((translation) => translation.label !== ""),
        hex: row.asset === null ? row.hex.trim() || null : null,
        assetId: row.asset?.id ?? null,
      })),
    };

    try {
      if (creatingNew) {
        const result = await api.query(createMaterialMutation, { input });
        await navigate({ to: "/materials/$id", params: { id: result.createMaterial.id } });
      } else {
        await api.query(updateMaterialMutation, { id: materialId, input });
        setSaved(true);
      }
    } catch (err: unknown) {
      setErrors(err instanceof Error ? err.message.split("\n") : [String(err)]);
    } finally {
      setPending(false);
    }
  }

  async function remove(): Promise<void> {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }

    setPending(true);

    try {
      await api.query(deleteMaterialMutation, { id: materialId });
      await navigate({ to: "/materials" });
    } catch (err: unknown) {
      setErrors(err instanceof Error ? err.message.split("\n") : [String(err)]);

      // A refused delete (the material is referenced by product definitions)
      // must not leave the confirmation armed for a blind second attempt.
      if (errorCodeOf(err) === "MATERIAL_IN_USE") {
        setConfirmDelete(false);
      }

      setPending(false);
    }
  }

  const current = textsFor(texts, language) ?? EMPTY_TEXTS;
  const fallback =
    language === DEFAULT_TEXT_LANGUAGE ? undefined : textsFor(texts, DEFAULT_TEXT_LANGUAGE);
  const title = current.label || (textsFor(texts, DEFAULT_TEXT_LANGUAGE)?.label ?? slug);

  return (
    <Page pageId="material-detail">
      <PageTitle>{creatingNew ? "Új anyag" : title}</PageTitle>
      {/* One item, not two: on mobile the dashboard keeps only the last inline
          action bar item, so separate save/delete items would hide the save. */}
      <PageActionBar>
        <ActionBarItem itemId="material-actions">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => {
                void save();
              }}
              disabled={pending}
            >
              {creatingNew ? "Létrehozás" : "Mentés"}
            </Button>
            {!creatingNew && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  void remove();
                }}
                disabled={pending}
              >
                {confirmDelete ? "Biztos? Kattints újra" : "Törlés"}
              </Button>
            )}
          </div>
        </ActionBarItem>
      </PageActionBar>
      <PageLayout>
        <PageBlock column="main" blockId="material-form" title="Anyag">
          {errors !== null && <ErrorNotice message={errors.join("\n")} />}
          {saved && (
            <Alert>
              <AlertTitle>Mentés sikeres.</AlertTitle>
            </Alert>
          )}

          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1 text-sm">
              <span>Azonosító</span>
              {creatingNew ? (
                <Input
                  value={newId}
                  onChange={(e) => {
                    setNewId(e.target.value);
                  }}
                />
              ) : (
                <span className="font-mono text-xs wrap-anywhere">{slug}</span>
              )}
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Név</span>
              <Input
                value={current.label}
                placeholder={fallback?.label}
                onChange={(e) => {
                  patchTexts({ label: e.target.value });
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Alcím</span>
              <Input
                value={current.subtitle}
                placeholder={fallback?.subtitle}
                onChange={(e) => {
                  patchTexts({ subtitle: e.target.value });
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Leírás</span>
              <Textarea
                rows={3}
                value={current.description}
                placeholder={fallback?.description}
                onChange={(e) => {
                  patchTexts({ description: e.target.value });
                }}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {thumbnail !== null && (
                <img
                  src={thumbnail.preview}
                  alt={thumbnail.name}
                  className="h-24 w-24 rounded border object-cover"
                />
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPickerTarget({ kind: "thumbnail" });
                }}
              >
                {thumbnail === null ? "Borítókép választása" : "Borítókép cseréje"}
              </Button>
              {thumbnail !== null && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setThumbnail(null);
                  }}
                >
                  Borítókép törlése
                </Button>
              )}
            </div>
          </div>
        </PageBlock>
        <PageBlock
          column="main"
          blockId="material-colors"
          title="Színek/minták"
          description="Minden színhez adj meg hexkódot VAGY képet."
        >
          <div className="flex flex-col gap-4">
            {colors.map((row) => (
              <div key={row.key} className="flex flex-wrap items-end gap-2 rounded border p-3">
                <label className="flex flex-col gap-1 text-sm">
                  <span>Kód</span>
                  <Input
                    className="w-32"
                    value={row.colorId}
                    onChange={(e) => {
                      updateColor(row.key, { colorId: e.target.value });
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Név</span>
                  <Input
                    className="w-40"
                    value={row.labels[language] ?? ""}
                    placeholder={
                      language === DEFAULT_TEXT_LANGUAGE
                        ? undefined
                        : row.labels[DEFAULT_TEXT_LANGUAGE]
                    }
                    onChange={(e) => {
                      updateColor(row.key, {
                        labels: { ...row.labels, [language]: e.target.value },
                      });
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Színkód</span>
                  <input
                    type="color"
                    className="h-9 w-14 cursor-pointer rounded border"
                    aria-label="Színkód választása"
                    value={
                      row.asset === null && /^#[0-9a-fA-F]{6}$/.test(row.hex) ? row.hex : "#ffffff"
                    }
                    onChange={(e) => {
                      updateColor(row.key, { hex: e.target.value, asset: null });
                    }}
                    disabled={row.asset !== null}
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {row.asset !== null && (
                    <img
                      src={row.asset.preview}
                      alt={row.asset.name}
                      className="h-12 w-12 rounded border object-cover"
                    />
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setPickerTarget({ kind: "color", key: row.key });
                    }}
                  >
                    {row.asset === null ? "Kép választása" : "Kép cseréje"}
                  </Button>
                  {row.asset !== null && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        updateColor(row.key, { asset: null });
                      }}
                    >
                      Kép törlése
                    </Button>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    removeColor(row.key);
                  }}
                >
                  Sor törlése
                </Button>
              </div>
            ))}
            <div>
              <Button type="button" variant="outline" onClick={addColor}>
                + Szín hozzáadása
              </Button>
            </div>
          </div>
        </PageBlock>
      </PageLayout>

      {pickerTarget !== null && (
        <AssetPickerDialog
          open
          onClose={() => {
            setPickerTarget(null);
          }}
          onSelect={(assets) => {
            const asset = { id: assets[0].id, name: assets[0].name, preview: assets[0].preview };

            if (pickerTarget.kind === "color") {
              updateColor(pickerTarget.key, { asset, hex: "" });
            } else {
              setThumbnail(asset);
            }

            setPickerTarget(null);
          }}
          multiSelect={false}
          title="Kép választása"
        />
      )}
    </Page>
  );
}
