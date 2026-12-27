import type { Diagram } from "db-schema-toolkit";

/**
 * The Mermaid export drops what a column type has in brackets. This writes a
 * length or an enum's name into the type itself, so a diagram still says
 * VARCHAR255 and ENUMRole. Longer contents, like NUMERIC(10,2) or a list of
 * values, are left for the export to drop: joined up they would mislead.
 */
export function withTypeDetails(diagram: Diagram): Diagram {
  return {
    ...diagram,
    tables: diagram.tables.map((table) => ({
      ...table,
      fields: table.fields.map((field) => ({ ...field, type: field.type.replace(/\((\w+)\)/g, "$1") })),
    })),
  };
}
