// Only imported by the isolated test Worker. All other traffic stays in the existing fixture.
let registered = false;
let stream;
let txtRecord;
const diagnostics = ["cache","present","mismatch","redirect"].map(name=>"https://"+name+".example.com/");
const proofs = diagnostics.map(Url=>({Url, AuthenticationCode:"B".repeat(32)}));
const host = "setup.example.com";
const root = "https://" + host + "/";
const google = "/webmasters/v3/sites/sc-domain:" + host;
const approved = "https://analyticsadmin.googleapis.com";
export function onboardingResponse(url, init) {
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  const path = decodeURIComponent(url.pathname);
  const ok = () => new Response(null, { status: 204 });
  const error = (reason, status) => Response.json({error: {message: "private diagnostic", errors:[{reason}]}}, {status});
  if (url.hostname === "dns.google") {
    if (url.searchParams.get("name") !== "pending.example.com" || url.searchParams.get("type") !== "TXT" ||
        url.href.includes("proof") || new Headers(init.headers).has("authorization")) return error("blocked",403);
    const values = ['"google-site-verification=proof-fixture"', '"google-site-verification=other"', '"unrelated-private-txt"'];
    return Response.json({Status:0,Answer:values.map(data=>({name:"pending.example.com.",type:16,data}))});
  }
  if (url.hostname === "analyticsdata.googleapis.com" && path === "/v1beta/properties/643:runRealtimeReport") {
    const filter = body.dimensionFilter?.filter;
    if (filter?.fieldName !== "streamId" || filter.stringFilter.matchType !== "EXACT" || filter.stringFilter.value !== "901")
      return error("unexpectedStream",400);
    return Response.json({rowCount:1,dimensionHeaders:body.dimensions,metricHeaders:body.metrics,
      rows:[{dimensionValues:[{value:"901"}],metricValues:["2","11","5"].map(value=>({value}))}]});
  }
  if (diagnostics.includes(url.href)) {
    if (init.redirect!=="manual" || new Headers(init.headers).has("authorization")) return error("blocked",403);
    if (url.hostname.startsWith("redirect.")) return Response.redirect("https://example.com/");
    const tag = '<meta name="MSVALIDATE.01" content="' + (url.hostname.startsWith("present.")?"B":"C").repeat(32) + '">';
    return new Response("<html><head>"+(url.hostname.startsWith("cache.")?"":tag)+"</head><body>private diagnostic"+tag+"</body></html>",
      {headers:{"content-type":"text/html","cf-cache-status":"HIT","age":"421"}});
  }
  if (url.hostname === "api.indexnow.org" && body.host === host && body.urlList?.[0] === root+"fresh" && /^[a-zA-Z0-9-]{43}$/.test(body.key))
    return new Response(null, {status:202});
  if (url.hostname === "www.googleapis.com") {
    if (method === "PUT" && path === google + "/sitemaps/" + root + "delegated.xml") return ok();
    if (method === "PUT" && path === google + "/sitemaps/" + root + "unconfirmed.xml") return error("unavailable",503);
    const site = body.site?.identifier;
    if (path === "/siteVerification/v1/token") {
      if (["prefix", "auth"].includes(site?.split("://")[1]?.split(".")[0]) && body.verificationMethod === "FILE")
        return Response.json({token:"googleabc123.html"});
      if (site === "denied.example.com") return error("insufficientPermissions",403);
      if (["pending.example.com",host,"change.example.com","dns.example.com"].includes(site) && body.verificationMethod === "DNS_TXT")
        return Response.json({token:"google-site-verification=proof-fixture"});
    }
    if (path === "/siteVerification/v1/webResource") {
      if (site === "pending.example.com") return error("verificationFailed",400);
      if (([host,"dns.example.com"].includes(site) && url.searchParams.get("verificationMethod") === "DNS_TXT") ||
          (site === "https://prefix.example.com/" && url.searchParams.get("verificationMethod") === "FILE"))
        return Response.json({id:"verified"});
    }
    if (method === "PUT" && [google,"/webmasters/v3/sites/sc-domain:dns.example.com",google + "/sitemaps/" + root + "sitemap.xml","/webmasters/v3/sites/https://prefix.example.com/"].includes(path)) return ok();
    if (method === "DELETE" && path === google + "/sitemaps/" + root + "old-sitemap.xml") return ok();
    if (method === "GET" && path === google) return Response.json({permissionLevel:"siteUnverifiedUser"});
  }
  if (url.hostname === "api.cloudflare.com" && ["Bearer dns-fixture","Bearer zone-only"].includes(new Headers(init.headers).get("authorization"))) {
    const id = "f".repeat(32);
    const name = "dns.example.com";
    if (path === "/client/v4/zones" && url.searchParams.get("name") === name)
      return Response.json({success:true,result:[{name,id,status:"active"}]});
    if (new Headers(init.headers).get("authorization") === "Bearer zone-only") return error("forbidden",403);
    if (path === "/client/v4/zones/" + id + "/dns_records") {
      if (method === "GET" && url.searchParams.get("name") === name && url.searchParams.get("type") === "TXT")
        return Response.json({result:[{name,type:"TXT",content:"unrelated-private-txt"},...txtRecord ? [txtRecord] : []]});
      if (!txtRecord && method === "POST" && body.name === name && body.type === "TXT" && body.content === '"google-site-verification=proof-fixture"') {
        txtRecord = body;
        return Response.json({result:body});
      }
    }
    return error("forbidden",403);
  }
  if (url.origin === approved) {
    if (path === "/v1beta/properties" && url.searchParams.get("filter") === "parent:accounts/15")
      return Response.json({properties:[{displayName:"Other",timeZone:"America/Denver",currencyCode:"USD",name:"properties/999"}]});
    if (path === "/v1beta/properties" && body.parent === "accounts/15") {
      if (body.displayName === "Interrupted") return error("unavailable",503);
      if (body.displayName === "Forbidden") return error("forbidden",403);
      if (body.displayName === "Catalog") return Response.json({name:"properties/643", ...body});
    }
    if (path === "/v1beta/properties/643/dataStreams") {
      if (method === "GET") return Response.json(stream ? {dataStreams:[stream]} : {});
      if (body.webStreamData?.defaultUri === "https://setup.example.com") {
        stream = {name:"properties/643/dataStreams/901",type:"WEB_DATA_STREAM",webStreamData:{...body.webStreamData,measurementId:"G-CATALOG"}};
        return Response.json(stream);
      }
    }
  }
  if (url.hostname === "ssl.bing.com" && url.searchParams.get("apikey") === "bing-setup") {
    if (path.endsWith("/GetUserSites")) return Response.json({d:registered ? [...proofs,{Url:root,AuthenticationCode:"A".repeat(32)}] : proofs});
    if (diagnostics.includes(body.siteUrl) && path.endsWith("/VerifySite")) return Response.json({d:false});
    if (body.siteUrl === root) {
      if (path.endsWith("/AddSite")) { registered = true; return Response.json({d:null}); }
      if (path.endsWith("/VerifySite")) return Response.json({d:true});
      if (path.endsWith("/SubmitFeed") && ["sitemap.xml","delegated.xml"].some(file=>body.feedUrl===root+file)) return Response.json({d:null});
      if (path.endsWith("/SubmitUrlBatch") && ["article","fresh"].some(file=>body.urlList?.[0]===root+file)) return Response.json({d:null});
    }
    if (url.searchParams.get("siteUrl") === root) {
      if (path.endsWith("/GetUrlSubmissionQuota")) return Response.json({d:{DailyQuota:1,MonthlyQuota:20}});
      return Response.json({d:[]});
    }
  }
  if (url.hostname === host && /^\/[a-zA-Z0-9-]{43}\.txt$/.test(path)) return new Response(path.slice(1,-4));
  if (url.hostname === "key.example.com" && path === "/already-published.txt") return new Response("already-published");
  if (url.hostname === "wrong.example.com") return new Response("another file");
}
