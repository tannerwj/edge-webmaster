import type { ConnectorPack } from "../registry";
import { clarityPack } from "./clarity";
import { bingPack } from "./bing";
import { cloudflarePack } from "./cloudflare";
import { ga4Pack } from "./ga4";
import { gscPack } from "./gsc";
import { pagespeedPack } from "./pagespeed";

import { indexNowPack } from "./indexnow";

export const PACKS: ConnectorPack[] = [gscPack, ga4Pack, bingPack, pagespeedPack, indexNowPack, cloudflarePack, clarityPack];
