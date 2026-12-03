import { ProductDefinitionSchema } from "../product-definition/index";

export const unitProduct = ProductDefinitionSchema.parse({
  id: "parna",
  basePrice: 9000,
  pricing: { kind: "unit" },
  forbiddenMaterialCombinations: [],
  fields: [
    {
      kind: "choice",
      id: "meret",
      label: { hu: "Méret" },
      presentation: "radio",
      visibility: { kind: "always" },
      options: [
        { id: "40", label: { hu: "40x40" }, price: 0 },
        { id: "50", label: { hu: "50x50" }, price: 2000 },
      ],
    },
    {
      kind: "toggle",
      id: "fodor",
      label: { hu: "Fodorral" },
      visibility: { kind: "always" },
      price: 1800,
    },
    {
      kind: "material",
      id: "anyag",
      label: { hu: "Anyag" },
      colorCount: { kind: "fixed", count: 1 },
      options: [
        { materialId: "wellsoft", price: 3000 },
        { materialId: "minky", price: 0 },
      ],
    },
    {
      kind: "choice",
      id: "szin",
      label: { hu: "Szín" },
      presentation: "color",
      visibility: { kind: "when-equal", fieldId: "fodor", value: true },
      options: [
        { id: "piros", label: { hu: "Piros" }, price: 500 },
        { id: "kek", label: { hu: "Kék" }, price: 0 },
      ],
    },
    {
      kind: "input",
      id: "felirat",
      label: { hu: "Felirat" },
      visibility: { kind: "always" },
      required: false,
      price: 0,
    },
    {
      kind: "input",
      id: "extra",
      label: { hu: "Extra" },
      visibility: { kind: "when-present", fieldId: "felirat" },
      required: false,
      price: 1500,
    },
    {
      kind: "embroidery",
      id: "hímzés",
      label: { hu: "Hímzés" },
      visibility: { kind: "always" },
      pricing: { kind: "per-word", pricePerWord: 700 },
    },
  ],
});

export const lengthProduct = ProductDefinitionSchema.parse({
  id: "fonott-racsvedo",
  basePrice: 0,
  pricing: { kind: "length", sourceFieldId: "sizes" },
  forbiddenMaterialCombinations: [],
  fields: [
    {
      kind: "choice",
      id: "sizes",
      label: { hu: "Méret" },
      presentation: "radio",
      visibility: { kind: "always" },
      options: [
        { id: "200", label: { hu: "200cm" }, price: 0 },
        { id: "380", label: { hu: "380cm" }, price: 0 },
      ],
      customValue: {},
    },
    {
      kind: "choice",
      id: "fonas",
      label: { hu: "Fonás" },
      presentation: "radio",
      visibility: { kind: "always" },
      options: [
        { id: "3", label: { hu: "Hármas" }, price: 8000 },
        { id: "6", label: { hu: "Hatos" }, price: 14_000 },
      ],
    },
    {
      kind: "material",
      id: "anyag",
      label: { hu: "Anyag" },
      colorCount: { kind: "from-field", fieldId: "fonas" },
      options: [
        { materialId: "velur", price: 0 },
        { materialId: "teddy", price: 400 },
      ],
    },
    {
      kind: "embroidery",
      id: "hímzés",
      label: { hu: "Hímzés" },
      visibility: { kind: "always" },
      pricing: { kind: "flat", price: 2500 },
    },
  ],
});
