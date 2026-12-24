import { Locale } from '../../i18n/i18n';

/** Lowercases, strips Latin accents and Arabic diacritics, and folds common Arabic letter variants. */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[’']/g, "'").toLowerCase().trim();
}
const words = (s: string) => ` ${normalize(s).replace(/[^\p{L}\p{N}']+/gu, ' ')} `;

const DARIJA_AR = ['واش', 'كيفاش', 'علاش', 'وين', 'فين', 'راهو', 'راهي', 'راني', 'بغيت', 'نحب', 'شحال', 'ديال', 'دروك', 'بزاف', 'تاع', 'ماشي', 'ما', 'كاين', 'مليح', 'شوية', 'هكا', 'هادي', 'هاد', 'برك', 'علابالي', 'نقدر', 'عندي', 'مازال'];
const FR = ['bonjour', 'salut', 'ma', 'mon', 'mes', 'je', 'suis', 'veux', 'commande', 'livraison', 'remboursement', 'probleme', 'merci', 'pas', 'est', 'ou', 'le', 'la', 'les', 'une', 'un', 'avec', 'pour', 'recu', 'retard', 'svp', 'j\'ai'];
const EN = ['hello', 'my', 'order', 'where', 'is', 'the', 'delivery', 'refund', 'problem', 'thanks', 'want', 'not', 'what', 'how', 'with', 'for', 'i', 'have', 'late', 'please'];
const ARABIZI = ['wesh', 'wach', 'rani', 'bghit', 'bghiti', 'win', 'kifach', 'kifah', 'mashi', 'dyal', 'diyal', 'chhal', 'barcha', 'mochkil', 'mouchkil', 'talabi', 'drahmi', 'flous', 'flousi', 'ahla', 'saha', 'khouya'];

/** Reply language: follows the script and words the person actually wrote; falls back to their saved preference. */
export function detectLanguage(text: string, preferred: Locale): Locale {
  const arabic = (text.match(/[\u0600-\u06ff]/g) ?? []).length;
  const letters = (text.match(/\p{L}/gu) ?? []).length || 1;
  const w = words(text);
  const hits = (list: string[]) => list.filter(x => w.includes(` ${normalize(x)} `)).length;
  if (arabic / letters >= 0.4) {
    if (hits(DARIJA_AR) > 0) return 'dz';
    return preferred === 'dz' ? 'dz' : 'ar';
  }
  const fr = hits(FR), en = hits(EN), dz = hits(ARABIZI);
  if (dz > 0 && dz >= fr && dz >= en) return 'dz'; // Latin-script Darija: we answer in Arabic-script Darija
  if (fr === 0 && en === 0) return preferred;
  return fr > en ? 'fr' : en > fr ? 'en' : preferred;
}

export type Intent = 'human' | 'refund' | 'complaint' | 'order_status' | 'thanks' | 'bye' | 'greeting' | 'none';
const K: Record<Exclude<Intent, 'none'>, string[]> = {
  human: ['agent', 'humain', 'conseiller', 'operateur', 'human', 'person', 'representative', 'parler a', 'speak to', 'talk to', 'موظف', 'وكيل', 'بشري', 'شخص', 'مسؤول', 'خدمه العملاء', 'khdma'],
  refund: ['rembours', 'refund', 'money back', 'استرجاع', 'استرداد', 'ارجاع المال', 'فلوسي', 'دراهمي', 'flousi', 'drahmi', 'remboursement'],
  complaint: ['probleme', 'problem', 'issue', 'retard', 'late', 'delay', 'casse', 'cassee', 'broken', 'damaged', 'manque', 'missing', 'pas recu', 'not received', 'did not arrive', 'didn\'t arrive', 'wrong', 'erreur', 'مشكل', 'مشكله', 'تاخر', 'تاخير', 'مكسور', 'ناقص', 'ما وصل', 'ماوصل', 'تالف', 'غلط', 'شكوي', 'شكايه', 'mochkil', 'mouchkil'],
  order_status: ['ou est', 'where is', "where's", 'status', 'statut', 'suivi', 'tracking', 'track', 'commande', 'order', 'طلبي', 'الطلب', 'طلب', 'وين', 'فين', 'حاله', 'talabi'],
  thanks: ['merci', 'thank', 'شكرا', 'بارك الله', 'saha'],
  bye: ['au revoir', 'bye', 'goodbye', 'مع السلامه', 'بصح السلامه', 'تصبح علي خير'],
  greeting: ['bonjour', 'bonsoir', 'salut', 'hello', 'hi', 'hey', 'مرحبا', 'سلام', 'اهلا', 'صباح الخير', 'مساء الخير', 'ahla', 'salam'],
};
const ORDER: Exclude<Intent, 'none'>[] = ['human', 'refund', 'complaint', 'order_status', 'thanks', 'bye', 'greeting'];

export function detectIntent(text: string): Intent {
  const w = words(text);
  for (const i of ORDER) if (K[i].some(k => w.includes(` ${normalize(k)} `) || (normalize(k).length >= 5 && w.includes(normalize(k))))) return i;
  return 'none';
}

export const NO_ORDER = ['aucune', 'aucun', 'none', 'no order', 'pas de commande', 'بلا طلب', 'لا يوجد', 'ما عنديش', 'بدون', 'non'];
export const saysNoOrder = (text: string) => { const w = words(text); return NO_ORDER.some(k => w.includes(` ${normalize(k)} `)); };

export const extractOrderRef = (text: string): { orderNo?: string; trackingNo?: string } => ({
  orderNo: /\bORD-\d{8}\b/i.exec(text)?.[0]?.toUpperCase(),
  trackingNo: /\bMSB-[0-9A-HJKMNP-TV-Z]{10}\b/i.exec(text)?.[0]?.toUpperCase(),
});

/** Masks phone numbers and e-mail addresses before text is kept in the assistant log. */
export const redact = (s: string) => s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\+?\d[\d\s().-]{7,}\d/g, '[phone]');
