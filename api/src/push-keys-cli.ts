import { generateVapidKeys } from './modules/notifications/webpush';
// Prints a new pair of push keys for .env. Generate them once; changing them later means every phone must turn notifications on again.
const k = generateVapidKeys();
console.log(`PUSH_VAPID_PUBLIC_KEY=${k.publicKey}\nPUSH_VAPID_PRIVATE_KEY=${k.privateKey}\nPUSH_SUBJECT=mailto:you@company.dz`);
