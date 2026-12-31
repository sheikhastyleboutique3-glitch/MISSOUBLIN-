/**
 * Algeria pack: PROPOSED values for an Algerian company, each with the public source it was checked against and the date of that check.
 * Nothing here is applied by itself. A person with the matching permission chooses items and gives a reason; settings are then changed
 * through the normal audited path, holidays are added to the calendar, and the payroll rules become a DRAFT rule set that still needs
 * the usual review, submission and approval by two people. An accountant or legal reviewer must confirm every value before real use:
 * laws change, and some sources disagree (noted below).
 */
export const PACK_CHECKED_ON = '2026-12-31';

export interface Source { title: string; url: string }
export interface PackItem {
  key: string;
  kind: 'setting' | 'holidays' | 'payroll_draft' | 'info';
  /** For kind=setting: which setting and the proposed value. */
  setting?: string; value?: unknown;
  sources: Source[];
  /** What to check, in plain words. Shown next to the item. */
  caution: string | null;
  /** Machine-readable facts shown in the screen (amounts, dates, rates). */
  facts?: Record<string, unknown>;
}

const SRC = {
  vat: [{ title: 'Code des taxes sur le chiffre d’affaires, art. 21 (19 %) et 23 (9 %)', url: 'https://tax.yurkap.com/fr-DZ' }, { title: 'Sindan Solutions: TVA 19 % / 9 %', url: 'https://sindansolutions.com/blog/tva-19-9-facture-algerie/' }],
  weekend: [{ title: 'Le Monde, 13 août 2009: repos hebdomadaire vendredi et samedi', url: 'https://www.lemonde.fr/afrique/article/2009/08/13/en-algerie-le-repos-hebdomadaire-fixe-aux-vendredi-et-samedi_1228153_3212.html' }],
  holidays: [{ title: 'Loi 63-278 du 26 juillet 1963 modifiée (Loi 18-12 : Yennayer)', url: 'https://legal-doctrine.com/en/edition/les-jours-feries-en-algerie' }, { title: 'Loi 23-10 du 26 juin 2023 : Aïd El Fitr et Aïd El Adha, 3 jours chacun (JORA n° 43)', url: 'https://natlex.ilo.org/dyn/natlex2/natlex2/files/download/115194/DZA-115194.pdf' }],
  snmg: [{ title: 'APS: SNMG porté de 20 000 à 24 000 DA à partir de janvier 2026', url: 'https://www.aps.dz/fr/presidence-news/mim6ow3o-augmentation-du-snmg-a-24-000-da-a-partir-de-janvier-2026' }, { title: 'TSA: entrée en vigueur du SNMG de 24 000 DA (décret présidentiel 26-01)', url: 'https://www.tsa-algerie.com/algerie-le-salaire-minimum-passe-a-24-000-da-effet-retroactif-des-le-1er-janvier/' }],
  irg: [{ title: 'Barème IRG, LF 2022 art. 31 / CIDTA art. 104 (DGI)', url: 'https://www.lnr-dz.com/2022/01/05/le-nouveau-bareme-de-lirg-devoile/' }, { title: 'Calcul de l’IRG sur salaire: abattement 40 %, exonération 30 000 DA, lissage', url: 'https://paie.algeride.com/guides/calcul-irg-salaire/' }],
  cnas: [{ title: 'Cotisations CNAS: 9 % salarié, 26 % employeur', url: 'https://paie.algeride.com/guides/cotisations-cnas/' }, { title: 'Cotisations CNAS: 9 % salarié, 25 % employeur (+ 0,5 % œuvres sociales)', url: 'https://winalco.dz/actualites/cotisations-cnas-2026-taux-employeur-salarie' }],
};

/** Fixed-date public holidays (Gregorian). Religious holidays follow the Hijri calendar and are announced officially each year. */
export const FIXED_HOLIDAYS: { md: string; name: string }[] = [
  { md: '01-01', name: 'رأس السنة الميلادية · Nouvel an' },
  { md: '01-12', name: 'يناير · Yennayer' },
  { md: '05-01', name: 'عيد العمال · Fête du travail' },
  { md: '07-05', name: 'عيد الاستقلال · Fête de l’indépendance' },
  { md: '11-01', name: 'عيد الثورة · Fête de la Révolution' },
];
export const RELIGIOUS_HOLIDAYS = [
  { name: 'رأس السنة الهجرية · 1er Moharram', days: 1 }, { name: 'عاشوراء · Achoura', days: 1 }, { name: 'المولد النبوي · Mawlid Ennabaoui', days: 1 },
  { name: 'عيد الفطر · Aïd El Fitr', days: 3 }, { name: 'عيد الأضحى · Aïd El Adha', days: 3 },
];

/** Monthly IRG brackets (the annual scale divided by 12) and the steps after it, as data for the rules engine. */
export const IRG_BRACKETS = [{ upTo: 20000, rate: 0 }, { upTo: 40000, rate: 23 }, { upTo: 80000, rate: 27 }, { upTo: 160000, rate: 30 }, { upTo: 320000, rate: 33 }, { upTo: null, rate: 35 }];
export const IRG_ADJUST = { roundBaseDownTo: 10, abatement: { pct: 40, min: 1000, max: 1500 }, exemptUpTo: 30000, smoothing: { from: 30000, to: 35000, multiplier: 137 / 51, minus: 27925 / 8 } };

/** The draft payroll rules. Codes, order and base references follow the engine's rules (earlier codes only). */
export const PAYROLL_DRAFT = {
  name: 'Algérie — proposition (à valider par le comptable)',
  legalNote: `Proposition du ${PACK_CHECKED_ON}, non vérifiée par un comptable. IRG: barème mensuel LF 2022, abattement 40 % (1 000 à 1 500 DA), exonération jusqu’à 30 000 DA, lissage 30 000–35 000 DA (IRG × 137/51 − 27 925/8). Non couverts: régime des travailleurs handicapés et retraités (lissage jusqu’à 42 500 DA), primes non cotisables mais imposables, plafonds éventuels, arrondi de l’IRG au dinar (le système garde les centimes). CNAS employeur: les sources consultées donnent 26 % ou 25 % (+0,5 %), à confirmer.`,
  rules: [
    { code: 'cnas_salarie', label: 'CNAS part salariale', kind: 'deduction', calc: 'percent', value: 9, statutory: true, legalReference: 'Sécurité sociale (CNAS), part salariale 9 % — référence exacte à compléter par le comptable' },
    { code: 'irg', label: 'IRG salaires', kind: 'deduction', calc: 'brackets', brackets: IRG_BRACKETS, subtract: ['cnas_salarie'], adjust: IRG_ADJUST, statutory: true, legalReference: 'CIDTA art. 104, barème LF 2022 art. 31' },
    { code: 'cnas_employeur', label: 'CNAS part patronale', kind: 'employer_cost', calc: 'percent', value: 26, statutory: true, legalReference: 'Sécurité sociale (CNAS), part patronale — 26 % ou 25 % selon les sources, à confirmer' },
  ],
};

export function algeriaPack(): PackItem[] {
  return [
    { key: 'vat_standard', kind: 'setting', setting: 'orders.tax_rate_percent', value: 19, sources: SRC.vat,
      caution: 'Le système applique un seul taux à toute la commande. Le taux réduit de 9 % (liste fermée, art. 23) et la question de savoir qui facture la TVA (la plateforme, le commerçant, ou les deux pour la livraison) doivent être décidés par le comptable.',
      facts: { standard: 19, reduced: 9 } },
    { key: 'weekend', kind: 'setting', setting: 'hr.weekend_days', value: [5, 6], sources: SRC.weekend,
      caution: 'Déjà la valeur par défaut. Les entreprises à travail continu peuvent avoir d’autres jours de repos par accord.' },
    { key: 'holidays_fixed', kind: 'holidays', sources: SRC.holidays, caution: 'Ajoute les 5 fêtes à date fixe de l’année choisie au calendrier (utilisé pour les congés et les présences). Les fêtes déjà présentes sont gardées.',
      facts: { holidays: FIXED_HOLIDAYS } },
    { key: 'holidays_religious', kind: 'info', sources: SRC.holidays, caution: 'Ces fêtes suivent le calendrier hégirien: leurs dates sont annoncées officiellement chaque année. Ajoutez-les dans Congés > Jours fériés après l’annonce. Le système ne les devine pas.',
      facts: { holidays: RELIGIOUS_HOLIDAYS } },
    { key: 'snmg', kind: 'info', sources: SRC.snmg, caution: 'Pour information: aucun contrat ne doit avoir un salaire de base inférieur. Le système ne le vérifie pas encore.', facts: { monthly_dzd: 24000, since: '2026-01' } },
    { key: 'payroll_draft', kind: 'payroll_draft', sources: [...SRC.cnas, ...SRC.irg],
      caution: 'Crée un BROUILLON de règles de paie (CNAS 9 %, IRG avec abattement, exonération et lissage, CNAS employeur). Rien n’est utilisé avant la relecture, l’envoi et l’approbation par deux personnes. La part patronale diffère selon les sources (25 % ou 26 %).',
      facts: { name: PAYROLL_DRAFT.name, rules: PAYROLL_DRAFT.rules.map(r => r.code) } },
  ];
}
