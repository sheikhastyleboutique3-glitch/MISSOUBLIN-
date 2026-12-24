/**
 * EXAMPLE obligations for a delivery marketplace operating in Algeria. They are a starting list, NOT legal advice and NOT a statement of what the law requires.
 *
 * Rules that keep this honest:
 * - Each example names the topic and the authority, nothing more. No deadlines, rates, thresholds or penalties are stated anywhere.
 * - `suggestedRef` is only a pointer to a text the legal reviewer should open. The five laws and ordinances cited were checked to exist (title and date) against
 *   published sources on the day they were added; their CURRENT wording, later amendments and exact articles were NOT checked. Loi 18-07 was reported to have been amended in 2025 (unconfirmed).
 * - An imported example is a DRAFT and cannot become active until a person with the verify permission confirms it against the official text and writes the citation.
 * - The frequency is a suggestion for the reviewer to confirm; it is not taken from the law.
 */
export interface ComplianceExample {
  key: string; category: string; authority: string; frequency: 'once' | 'monthly' | 'quarterly' | 'yearly' | 'on_event' | 'custom'; suggestedRef?: string;
  title: { ar: string; fr: string; en: string }; description: { ar: string; fr: string; en: string };
}

export const COMPLIANCE_EXAMPLES: ComplianceExample[] = [
  { key: 'commercial_register', category: 'commercial_registry', authority: 'CNRC', frequency: 'custom',
    title: { ar: 'السجل التجاري محيَّن وساري', fr: 'Registre du commerce à jour et valide', en: 'Commercial register entry valid and up to date' },
    description: { ar: 'التأكد من أن بيانات السجل التجاري (النشاط، العنوان، الممثلون) تطابق الواقع، وتسجيل أي تعديل.', fr: "Vérifier que les mentions du registre du commerce (activité, adresse, représentants) correspondent à la réalité et enregistrer tout changement.", en: 'Check that the commercial register details (activity, address, representatives) match reality and record any change.' } },
  { key: 'tax_identification', category: 'tax', authority: 'DGI', frequency: 'on_event',
    title: { ar: 'أرقام التعريف الجبائي والإحصائي مسجلة ومحيَّنة', fr: "Identifiants fiscal et statistique détenus et à jour", en: 'Tax and statistical identification numbers held and up to date' },
    description: { ar: 'متابعة أن أرقام التعريف الخاصة بالشركة صحيحة وتُستعمل في المعاملات حسب المطلوب. يحدد المختص ما يلزم.', fr: "Suivre que les numéros d'identification de la société sont corrects et utilisés comme exigé. Le juriste précise ce qui s'applique.", en: "Track that the company's identification numbers are correct and used where required. The reviewer states what applies." } },
  { key: 'periodic_tax_return', category: 'tax', authority: 'DGI', frequency: 'custom',
    title: { ar: 'التصريح الجبائي الدوري (سلسلة G رقم 50)', fr: 'Déclaration fiscale périodique (série G n° 50)', en: 'Periodic tax return (series G no. 50)' },
    description: { ar: 'يتوقف الموعد والدورية على النظام الجبائي للشركة. يؤكدهما المحاسب أو المستشار الجبائي قبل التفعيل.', fr: "L'échéance et la périodicité dépendent du régime fiscal de la société. À confirmer par le comptable ou le conseil fiscal avant activation.", en: "Deadline and frequency depend on the company's tax regime. The accountant or tax adviser confirms them before activation." } },
  { key: 'annual_accounts_filing', category: 'commercial_registry', authority: 'CNRC', frequency: 'yearly',
    title: { ar: 'إيداع الحسابات السنوية', fr: 'Dépôt des comptes annuels', en: 'Filing of annual accounts' },
    description: { ar: 'إيداع القوائم المالية السنوية لدى الجهة المختصة إن كان ذلك مطلوبًا على شكل الشركة. يؤكد المختص الانطباق والموعد.', fr: "Dépôt des états financiers annuels auprès de l'organisme compétent si la forme de la société l'exige. Le juriste confirme l'applicabilité et l'échéance.", en: "Filing of annual financial statements with the competent body if the company's legal form requires it. The reviewer confirms applicability and deadline." } },
  { key: 'employee_social_registration', category: 'social_security', authority: 'CNAS', frequency: 'on_event',
    title: { ar: 'تسجيل العمال الجدد في الضمان الاجتماعي', fr: 'Affiliation des nouveaux salariés à la sécurité sociale', en: 'Registration of new employees with social security' },
    description: { ar: 'تسجيل كل موظف جديد لدى الصندوق المختص ضمن الأجل الذي يحدده المختص.', fr: "Affilier chaque nouveau salarié auprès de la caisse compétente dans le délai que précisera le juriste.", en: 'Register each new employee with the competent fund within the period the reviewer specifies.' } },
  { key: 'social_contributions_declaration', category: 'social_security', authority: 'CNAS', frequency: 'custom',
    title: { ar: 'التصريح الدوري باشتراكات الضمان الاجتماعي', fr: 'Déclaration périodique des cotisations sociales', en: 'Periodic declaration of social security contributions' },
    description: { ar: 'تصريح ودفع الاشتراكات حسب الدورية والمواعيد التي يؤكدها المختص. لم تُدخَل أي نسب هنا.', fr: "Déclaration et paiement des cotisations selon la périodicité et les échéances confirmées par le juriste. Aucun taux n'est saisi ici.", en: 'Declaration and payment of contributions at the frequency and dates the reviewer confirms. No rates are entered here.' } },
  { key: 'labour_relations', category: 'labour', authority: 'Inspection du travail', frequency: 'on_event', suggestedRef: 'Loi n° 90-11 du 21 avril 1990 relative aux relations de travail',
    title: { ar: 'الامتثال لقانون علاقات العمل', fr: 'Conformité à la législation sur les relations de travail', en: 'Compliance with labour-relations legislation' },
    description: { ar: 'مراجعة عقود العمل وساعات العمل والإجازات والتأديب مقابل النص الساري. تحدد الشركة البنود التي تتتبعها.', fr: "Revoir contrats, durée du travail, congés et discipline au regard du texte en vigueur. La société précise les points suivis.", en: 'Review employment contracts, working time, leave and discipline against the text in force. The company decides which points to track.' } },
  { key: 'occupational_health_safety', category: 'health_safety', authority: 'Inspection du travail / médecine du travail', frequency: 'custom', suggestedRef: "Loi n° 88-07 du 26 janvier 1988 relative à l'hygiène, à la sécurité et à la médecine du travail",
    title: { ar: 'الوقاية الصحية والأمن وطب العمل', fr: 'Hygiène, sécurité et médecine du travail', en: 'Occupational hygiene, safety and medicine' },
    description: { ar: 'تنظيم الفحوص الطبية والتجهيزات والتدريب حسب ما يؤكده المختص لكل موقع (مستودع، مكتب، أسطول).', fr: "Organiser visites médicales, équipements et formations selon ce que confirme le juriste pour chaque site (entrepôt, bureau, flotte).", en: 'Arrange medical checks, equipment and training as the reviewer confirms for each site (warehouse, office, fleet).' } },
  { key: 'personal_data_protection', category: 'data_protection', authority: 'ANPDP', frequency: 'on_event', suggestedRef: 'Loi n° 18-07 du 10 juin 2018 relative à la protection des personnes physiques dans le traitement des données à caractère personnel (modifications ultérieures à vérifier)',
    title: { ar: 'حماية المعطيات الشخصية', fr: 'Protection des données à caractère personnel', en: 'Personal data protection' },
    description: { ar: 'مراجعة معالجة بيانات العملاء والسائقين والموظفين، وتحديد ما يلزم من تصريح أو ترخيص لدى الهيئة الوطنية. بيانات هوية الموظفين وحسابات البنوك مشفّرة في النظام لكن ذلك لا يُغني عن المراجعة القانونية.', fr: "Revoir le traitement des données des clients, livreurs et salariés et déterminer les déclarations ou autorisations requises auprès de l'autorité nationale. Le chiffrement existant ne remplace pas la revue juridique.", en: "Review how customer, driver and employee data is processed and determine which declarations or authorisations the national authority requires. Existing encryption does not replace the legal review." } },
  { key: 'electronic_commerce', category: 'ecommerce', authority: 'À confirmer', frequency: 'on_event', suggestedRef: 'Loi n° 18-05 du 10 mai 2018 relative au commerce électronique',
    title: { ar: 'الامتثال لقانون التجارة الإلكترونية', fr: 'Conformité à la loi sur le commerce électronique', en: 'Compliance with the e-commerce law' },
    description: { ar: 'تحديد ما إذا كانت المنصة تخضع للقانون وأي التزامات تخص العرض والفوترة والتسجيل. لا تُفترض أي التزامات هنا.', fr: "Déterminer si la plateforme entre dans le champ de la loi et quelles obligations (offre, facturation, inscription) en découlent. Aucune obligation n'est présumée ici.", en: 'Determine whether the platform falls within the law and which duties (offers, invoicing, registration) follow. No duty is assumed here.' } },
  { key: 'fleet_vehicle_insurance', category: 'transport', authority: 'Assureur / CNA', frequency: 'custom', suggestedRef: "Ordonnance n° 74-15 du 30 janvier 1974 relative à l'obligation d'assurance des véhicules automobiles et au régime d'indemnisation des dommages",
    title: { ar: 'تأمين مركبات الأسطول', fr: 'Assurance des véhicules de la flotte', en: 'Fleet vehicle insurance' },
    description: { ar: 'التحقق من أن كل مركبة مؤمَّنة وأن التأمين لا ينتهي أثناء التشغيل. تُسجَّل تواريخ الوثائق كل على حدة.', fr: "Vérifier que chaque véhicule est assuré et que l'assurance n'expire pas en exploitation. Les dates des polices sont suivies une par une.", en: 'Check every vehicle is insured and that cover does not lapse in service. Policy dates are tracked one by one.' } },
  { key: 'fleet_technical_inspection', category: 'transport', authority: 'À confirmer', frequency: 'custom',
    title: { ar: 'الفحص التقني لمركبات الأسطول', fr: 'Contrôle technique des véhicules de la flotte', en: 'Technical inspection of fleet vehicles' },
    description: { ar: 'متابعة صلاحية الفحص التقني لكل مركبة. يحدد المختص الدورية والجهة.', fr: "Suivre la validité du contrôle technique de chaque véhicule. Le juriste précise la périodicité et l'organisme.", en: 'Track technical-inspection validity for each vehicle. The reviewer states the frequency and the body.' } },
];
