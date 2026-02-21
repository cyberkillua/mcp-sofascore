import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { chromium } from "playwright";
import { z } from "zod";

const server = new McpServer({
  name: "sofascore",
  version: "1.0.0",
});

// Define the tool
server.tool(
  "get_match_data",
  "Get match info from Sofascore - lineups, formations, injuries, odds. Input should be team names with date like 'Wolves vs Arsenal 18 Feb 2026'",
  {
    query: z.string().describe("Match search query with teams and date"),
  },
  async ({ query }) => {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    try {
      // Search for match URL via Serper
      const serperKey = process.env.SERPER_API_KEY;
      const searchResponse = await fetch("https://google.serper.dev/search", {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey!,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ q: `${query} sofascore` }),
      });

      const searchResults = await searchResponse.json();

      let sofascoreUrl = null;
      for (const result of searchResults.organic || []) {
        if (result.link?.includes("sofascore.com/football/match/")) {
          sofascoreUrl = result.link;
          break;
        }
      }

      if (!sofascoreUrl) {
        await browser.close();
        return {
          content: [{ type: "text", text: "Could not find match: " + query }],
        };
      }

      await page.goto(sofascoreUrl, {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });

      await page.waitForTimeout(5000);

      const matchData = await page.evaluate(() => {
        const text = document.body.innerText;
        const lines = text
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        const data: Record<string, any> = {};

        for (let i = 0; i < Math.min(50, lines.length); i++) {
          if (lines[i].match(/^\d{2}:\d{2}$/) && lines[i - 1] && lines[i + 1]) {
            data.homeTeam = lines[i - 1];
            data.awayTeam = lines[i + 2] || lines[i + 1];
            break;
          }
        }

        const formationMatches = text.match(/(\d-\d-\d)/g);
        if (formationMatches && formationMatches.length >= 2) {
          data.homeFormation = formationMatches[0];
          data.awayFormation = formationMatches[1];
        }

        const injuries: { player: string; status: string }[] = [];
        for (let i = 0; i < lines.length; i++) {
          if (lines[i] === "Out" || lines[i] === "Doubtful") {
            const playerName = lines[i - 1];
            if (playerName && !playerName.includes("Injuries")) {
              injuries.push({ player: playerName, status: lines[i] });
            }
          }
        }
        data.injuries = injuries;

        const posMatch = text.match(
          /rank (\d+)(?:st|nd|rd|th).*hold (\d+)(?:st|nd|rd|th)/,
        );
        if (posMatch) {
          data.homePosition = posMatch[1];
          data.awayPosition = posMatch[2];
        }

        const oddsSection = text.match(
          /(\d+\.?\d*)\s*X\s*(\d+\.?\d*)\s*2\s*(\d+\.?\d*)/,
        );
        if (oddsSection) {
          data.odds = {
            homeWin: oddsSection[1],
            draw: oddsSection[2],
            awayWin: oddsSection[3],
          };
        }

        const dateMatch = text.match(/(\d{2}\/\d{2}\/\d{4})\s*(\d{2}:\d{2})/);
        if (dateMatch) {
          data.date = dateMatch[1];
          data.time = dateMatch[2];
        }

        return data;
      });

      await browser.close();

      return {
        content: [{ type: "text", text: JSON.stringify(matchData, null, 2) }],
      };
    } catch (error) {
      await browser.close();
      return {
        content: [{ type: "text", text: `Error: ${error}` }],
      };
    }
  },
);

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Sofascore MCP server running");
}

main().catch(console.error);
