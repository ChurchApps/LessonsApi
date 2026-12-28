import { Environment } from ".";

interface HubspotCompany {
  id: string;
}

export class HubspotHelper {
  private static async request<T>(method: string, path: string, body: unknown): Promise<T> {
    const response = await fetch("https://api.hubapi.com/crm/v3/objects/companies" + path, {
      method,
      headers: { Authorization: "Bearer " + Environment.hubspotKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`HubSpot ${method} companies failed with status ${response.status}: ${(await response.text()).slice(0, 500)}`);
    return await response.json() as T;
  }

  static async lookupCompanByChurchId(churchId: string) {
    const found = await this.request<{ results: HubspotCompany[] }>("POST", "/search", { filterGroups: [{ filters: [{ propertyName: "church_id", operator: "EQ", value: churchId }] }], limit: 1 });
    return found.results[0];
  }

  static async setProperties(companyId: string, properties: Record<string, unknown>) {
    try {
      return await this.request<HubspotCompany>("PATCH", "/" + encodeURIComponent(companyId), { properties });
    } catch (error) {
      console.log(error);
      return { error };
    }
  }
}
