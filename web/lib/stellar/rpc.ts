import { Contract, rpc, scValToNative, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { PASSPHRASE, RPC } from './config';

export const server = new rpc.Server(RPC);

/// A read that costs nothing: simulate the call, keep the return value.
///
/// Simulation needs a source account but never charges it, so any funded
/// testnet account works. This one is the deployer, and it holds nothing that
/// a simulation could spend.
const READER = 'GBRTAI652CMHCAFC6GCYXASWFM2GR7DNRF5QUYA643YGUT3FUAK6GXE4';

let account: Awaited<ReturnType<typeof server.getAccount>> | null = null;
let fetched = 0;

async function reader() {
  // The sequence number does not matter for a simulation, so this is cached
  // for a minute rather than fetched before each of the seventy reads a
  // snapshot makes.
  if (!account || Date.now() - fetched > 60_000) {
    account = await server.getAccount(READER);
    fetched = Date.now();
  }
  return account;
}

/// One contract read.
///
/// Null means the contract had nothing to say. A network that did not answer
/// is a different thing: the public RPC drops requests when several visitors
/// arrive together, and calling that null put a zero on the screen where a
/// price or a balance belongs. So it is asked again, and if it still does not
/// answer this throws, which leaves the last good numbers up.
export async function read<T = unknown>(
  contractId: string,
  fn: string,
  args: xdr.ScVal[] = [],
): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const tx = new TransactionBuilder(await reader(), { fee: '100', networkPassphrase: PASSPHRASE })
        .addOperation(new Contract(contractId).call(fn, ...args))
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) return null;
      if (!sim.result?.retval) return null;
      return scValToNative(sim.result.retval) as T;
    } catch (e) {
      if (attempt >= 4) throw e;
      // Spread out, so seventy reads refused together do not return together.
      await new Promise((r) => setTimeout(r, 200 * 2 ** attempt + Math.random() * 300));
    }
  }
}
