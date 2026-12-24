import type {GenesisDeployment} from './genesis-gold.ts';
// Genesis deployments the GOLD book accepts paid orders for. Each entry pins chain, contract, runtime code hash, deploy
// block, the payment currency (native ETH), both immutable costs (ethCost in wei, goldCost), the EIP-712 domain version
// and the payment recipient (all read back from the deployed contract before an entry is added).
// Owner 2026-12-23: a paid mint is ETH + GOLD at one fixed price; there are no payment tokens.
// Production is empty: the mainnet contract is not deployed, so
// every reservation is refused (MINT_DEPLOYMENT_UNKNOWN) even if the mint control were switched on. The entry is added,
// and this file re-reviewed, only after the mainnet deployment.
// Append-only while any order of an entry is held: the cron settles holds only for entries listed here, so removing or
// renaming an entry would leave its holds reserved. An identical retry of a held order is answered from the stored
// order, so correcting a price never turns a retry into a refusal (World audit 8febfeed finding 4).
export const GENESIS_DEPLOYMENTS:readonly GenesisDeployment[]=Object.freeze([]);
