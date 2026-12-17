// Pleiad の web/ui/side-tools/translations.ts（fa5c77882）の写し
export type SideToolsTranslation = (key: string, values?: Record<string, unknown>) => string;

export const untranslated: SideToolsTranslation = key => key;
