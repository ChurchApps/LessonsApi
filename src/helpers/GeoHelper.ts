import { Repositories } from "../repositories";
import { IpDetail } from "../models";
import { Environment } from "./Environment";
import { IpHelper } from "./IpHelper";

// The parts of an ipgeolocation.io response that we read.
interface GeoResponse {
  ip: string;
  city: string;
  state_prov: string;
  country_name: string;
  isp: string;
  latitude: string;
  longitude: string;
}

export class GeoHelper {
  static async lookupMissing() {
    // Skip if API key is missing
    if (!Environment.ipGeoKey) {
      console.warn("GeoHelper.lookupMissing skipped: missing ipGeoKey");
      return;
    }

    const baseUrl = "https://api.ipgeolocation.io/ipgeo?apiKey=" + Environment.ipGeoKey + "&ip=";
    const pending = await Repositories.getCurrent().ipDetails.loadPendingLookup();
    if (!Array.isArray(pending) || pending.length === 0) return;

    // Process sequentially with light delay; stop on 429 to respect rate limits
    for (const ip of pending) {
      // Addresses recorded from calls inside the VPC (10.x, 127.0.0.1) can never be located; the
      // provider answers 423 for them and the old loop logged that every five minutes.
      if (!IpHelper.isPublic(ip)) continue;
      try {
        const resp = await fetch(baseUrl + ip, { signal: AbortSignal.timeout(15000) });
        if (resp.status === 429) {
          console.warn("GeoHelper.lookupMissing rate limited (429). Pausing remaining lookups until next run.");
          break; // leave remaining pending for a future invocation
        }
        if (resp.status === 423) {
          // The provider refuses this address (bogon / reserved); it will not succeed on a retry.
          console.warn("GeoHelper.lookupMissing: provider refused ip", ip, "(423)");
          continue;
        }
        if (!resp.ok) throw new Error("Request failed with status code " + resp.status);
        const data = await resp.json() as GeoResponse;
        const detail: IpDetail = { ipAddress: data.ip, city: data.city, state: data.state_prov, country: data.country_name, isp: data.isp, lat: parseFloat(data.latitude), lon: parseFloat(data.longitude) };
        await Repositories.getCurrent().ipDetails.save(detail);
        // small delay to avoid hammering the API
        await new Promise(r => setTimeout(r, 200));
      } catch (e) {
        console.error("GeoHelper.lookupMissing failed for ip", ip, (e as Error)?.message || e);
        // continue with next IP
      }
    }
  }
}
