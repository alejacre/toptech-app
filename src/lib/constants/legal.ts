/**
 * Effective dates shown as "last updated" on the legal pages. Bump the matching
 * constant when the corresponding copy in messages/*.json changes; the pages
 * must never show "today" as if the document changed on every visit.
 */
export const TERMS_EFFECTIVE_AT = '2026-11-03T00:00:00.000Z';
export const COOKIES_POLICY_EFFECTIVE_AT = '2026-10-29T00:00:00.000Z';
export const PRIVACY_POLICY_EFFECTIVE_AT = '2026-11-03T00:00:00.000Z';

export const DATA_CONTROLLER_FIELDS = [
  'controllerName',
  'controllerTaxId',
  'controllerAddress',
  'contactEmail',
] as const;
export type DataControllerField = (typeof DATA_CONTROLLER_FIELDS)[number];

/**
 * Data controller identity for the privacy policy (GDPR art. 13, LSSI art. 10),
 * shared by every locale as next-intl params: full legal name, NIF/CIF, postal
 * address (street name untranslated in every locale) and privacy contact email.
 */
export const DATA_CONTROLLER: Readonly<Record<DataControllerField, string>> = {
  controllerName: 'Laura Pérez',
  controllerTaxId: '00000000T',
  controllerAddress: 'Calle Ejemplo 1, 28001 Madrid',
  contactEmail: 'admin@toptech.es',
};

/** Controller params plus the ICU `select` flags that drop the clause of an empty field. */
export type DataControllerParams = Record<DataControllerField, string> & {
  hasTaxId: 'yes' | 'no';
  hasAddress: 'yes' | 'no';
};

/**
 * Params for the privacy copy. An unset field renders a visible
 * `[PENDING field]` marker outside production. In production it stays empty
 * and its clause is omitted (`hasTaxId` / `hasAddress` are `no`), so the copy
 * never shows a dangling "con NIF/CIF" or "domicilio en .".
 */
export function getDataControllerParams(
  isProduction: boolean,
  values: Readonly<Record<DataControllerField, string>> = DATA_CONTROLLER,
): DataControllerParams {
  const params = {} as Record<DataControllerField, string>;
  for (const field of DATA_CONTROLLER_FIELDS) {
    const value = values[field].trim();
    params[field] = value || (isProduction ? '' : `[PENDING ${field}]`);
  }
  return {
    ...params,
    hasTaxId: params.controllerTaxId ? 'yes' : 'no',
    hasAddress: params.controllerAddress ? 'yes' : 'no',
  };
}
