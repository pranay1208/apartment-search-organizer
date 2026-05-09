const cheerio = require('cheerio')
require('dotenv').config();

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const NOTION_DATABASE_ID = process.env.NOTION_DATABASE_ID; // Flat Search 2026 database id
const NOTION_VERSION = "2022-06-28";

if (!NOTION_TOKEN) throw new Error("Missing NOTION_TOKEN env var");
if (!NOTION_DATABASE_ID) throw new Error("Missing NOTION_DATABASE_ID env var");

function parseNumberLoose(s) {
    if (!s) return null;
    // "HK$ 23,000" -> 23000, "420 sqft" -> 420
    const cleaned = String(s).replace(/,/g, "");
    const m = cleaned.match(/(\d+(\.\d+)?)/);
    return m ? Number(m[1]) : null;
}

async function fetchText(url) {
    const res = await fetch(url, {
        redirect: "follow",
        headers: {
            // Some sites block default user agents; you may need to tweak this.
            "User-Agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
            Accept: "text/html,application/xhtml+xml",
        },
    });
    if (!res.ok) throw new Error(`Failed to fetch listing: ${res.status} ${res.statusText}`);
    return await res.text();
}

/**
 * Customize this per listing site.
 * Best practice: look for embedded JSON (window.__NEXT_DATA__, application/ld+json, etc.)
 * rather than brittle CSS selectors.
 */
function parseListingHtml(html, url) {
    const $ = cheerio.load(html);

    // Very rough defaults. Replace with real selectors / JSON parsing for your site.
    let buildingName = $("ol li a").eq(4).text().trim();
    if (!buildingName) {
        buildingName = $("table tr .table_right .pairValue").eq(3).text().trim();
    }
    if (buildingName.includes('ft²')) {
        buildingName = $("table tr .table_right .pairValue").eq(4).text().trim();
    }

    // Example placeholder selectors:
    const rentText = $(".price").text().trim();
    const areaText = $("table tr .table_right .pairValue").eq(2).text().trim();
    const locationText = $("ol li a").eq(3).text().trim();

    const coverImageUrl = $("#mySliderPictures_thumbDiv a").attr("href"); 

    return {
        name: buildingName || "Unknown Building",
        propertyLink: url,
        askingRent: parseNumberLoose(rentText), // HKD number
        area: parseNumberLoose(areaText), // sqft number
        location: locationText || null,
        status: "Created", 
        coverUrl: coverImageUrl || null,
    };
}

async function notionCreatePageInDatabase(listing) {
    const payload = {
        parent: { database_id: NOTION_DATABASE_ID },
        properties: {
            // These property names must exactly match your database schema:
            Name: { title: [{ text: { content: listing.name } }] },
            "Property Link": { url: listing.propertyLink },
            Status: { status: { name: listing.status } },

            // Only set if present
            ...(listing.askingRent != null ? { "Asking Rent": { number: listing.askingRent } } : {}),
            ...(listing.area != null ? { Area: { number: listing.area } } : {}),
            ...(listing.location
                ? { Location: { rich_text: [{ text: { content: listing.location } }] } }
                : {}),
        },
    };

    if(listing.coverUrl) {
        payload.cover = {
            type: "external",
            external: {
                url: listing.coverUrl
            }
        };
    }

    const res = await fetch("https://api.notion.com/v1/pages", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${NOTION_TOKEN}`,
            "Notion-Version": NOTION_VERSION,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
    });

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Notion create page failed: ${res.status} ${res.statusText}\n${text}`);
    }

    return await res.json();
}

async function main() {
    const listingUrl = process.argv[2];
    if (!listingUrl) throw new Error('Pass a listing URL: node createListingRow.mjs "https://..."');

    const html = await fetchText(listingUrl);
    const listing = parseListingHtml(html, listingUrl);
    console.log("Parsed listing data:", listing);

    const created = await notionCreatePageInDatabase(listing);
    console.log("Created Notion page:", created.url);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});