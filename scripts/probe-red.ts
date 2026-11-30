import { encodeFunctionData, formatUnits } from "viem";
import { boothOf, readSpawned, taskAsset, RED_PACKET_ABI } from "/workspace/src/lib/red-packet.ts";
import { createPublicClient, http } from "viem";

const WHO = "0x585d2df4b8fdda783b074555e6f3787e3fcb39d7";

const x = createPublicClient({ transport: http("https://rpc.xlayer.tech", { timeout: 20_000 }) });
const b = createPublicClient({ transport: http("https://bsc.publicnode.com", { timeout: 20_000 }) });

const now = Math.floor(Date.now() / 1000);

async function main() {
  for (const chain of ["xlayer", "bsc"] as const) {
    console.log("BOOTH", chain, boothOf(chain));
    const rows = await readSpawned(chain, WHO);
    console.log(chain, "count", rows.length);
    for (const row of rows) {
      const task = taskAsset(row.chain, row.hi);
      const left = Number(row.endsAt) - now;
      console.log(
        JSON.stringify({
          chain: row.chain,
          addr: row.address,
          prize: row.asset?.id,
          task: task?.id,
          gate: row.gate,
          spot: row.spotNeed.toString(),
          perp: row.perpNeed.toString(),
          hi: row.hi.toString(),
          left,
          bal: row.balance.toString(),
          ends: row.endsAt.toString(),
          maker: row.maker,
          packets: row.packetsLeft.toString(),
          prizeOf: row.prizeOf.toString(),
          traded: row.tradedDay.toString(),
          last: row.lastDay.toString(),
        }),
      );
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
