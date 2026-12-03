const ALLOWED_HOSTS = new Set([
    "maps.app.goo.gl",
    "goo.gl",
    "www.google.com",
    "google.com",
    "maps.google.com"
]);

function extractCoords(text) {
    const raw = String(text || "");
    const placeMatch = raw.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    if (placeMatch) return { lat: parseFloat(placeMatch[1]), lng: parseFloat(placeMatch[2]) };

    const queryMatch = raw.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i);
    if (queryMatch) return { lat: parseFloat(queryMatch[1]), lng: parseFloat(queryMatch[2]) };

    const atMatch = raw.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (atMatch) return { lat: parseFloat(atMatch[1]), lng: parseFloat(atMatch[2]) };

    return null;
}

module.exports = async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    const rawUrl = req.query && req.query.url ? String(req.query.url).trim() : "";
    if (!rawUrl) {
        return res.status(400).json({ error: "Missing url query parameter" });
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (_) {
        return res.status(400).json({ error: "Invalid URL" });
    }

    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
        return res.status(400).json({ error: "Only official Google Maps HTTPS URLs are allowed" });
    }

    try {
        let currentUrl = parsed.toString();
        for (let hop = 0; hop < 5; hop++) {
            const direct = extractCoords(currentUrl);
            if (direct) {
                return res.status(200).json({ ...direct, resolvedUrl: currentUrl });
            }
            const resp = await fetch(currentUrl, { method: "GET", redirect: "manual" });
            const loc = resp.headers.get("location");
            if (loc) {
                const next = new URL(loc, currentUrl);
                if (!ALLOWED_HOSTS.has(next.hostname.toLowerCase())) {
                    break;
                }
                currentUrl = next.toString();
                continue;
            }
            const html = await resp.text();
            const fromHtml = extractCoords(html);
            if (fromHtml) {
                return res.status(200).json({ ...fromHtml, resolvedUrl: currentUrl });
            }
            break;
        }
        return res.status(422).json({ error: "No coordinates found in Google Maps link", resolvedUrl: currentUrl });
    } catch (err) {
        return res.status(502).json({ error: "Failed to resolve Google Maps short link" });
    }
};
