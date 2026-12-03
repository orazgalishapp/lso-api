import { Logger } from '@nestjs/common';

export interface LeadNotifier {
  newLead(lead: { id: string; companyName: string; teamSize: string }): Promise<void>;
}

/** Until the sales channel (email / Telegram / CRM) is chosen: write to the log. */
export class LogLeadNotifier implements LeadNotifier {
  private readonly log = new Logger('B2B');
  async newLead(lead: { id: string; companyName: string; teamSize: string }) {
    this.log.log(`new lead ${lead.id} (${lead.teamSize})`);
  }
}
