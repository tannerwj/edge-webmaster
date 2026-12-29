import { sha256Hex } from "../effects/program";
import type { Site } from "../sites/model";


interface Catalog { brand: string; competitors: string[]; aliases: string[] }

export function brandList(site: { name: string; profile: Pick<Site["profile"],"aliases"|"competitors"> }): Catalog {
  return {
    brand: site.name, aliases: [...site.profile.aliases].sort(),
    competitors: site.profile.competitors.filter(c => c !== site.name).sort(),
  };
}

export function brandKey({ brand, competitors, aliases }: Catalog) {
  return sha256Hex(JSON.stringify([brand, competitors, aliases]));
}
