// Mağaza ödeme vadesi (#58): sipariş tarihinden sonra pazaryerinin ödemeyi yaptığı gün sayısı. Nakit akışı takvimi
// (`cashForecast`) tahsilatı sipariş günü + vade gününe koyar. Vadesi girilmemiş mağaza tahmine girmez.
import type { Channel } from "./model";

export const maxPayoutDays = 120;
export type PayoutTerm = {channel: Channel; account: string; days: number; revision: string; updatedAt: number};
