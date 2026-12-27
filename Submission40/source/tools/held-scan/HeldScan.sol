// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;
interface IOwnerOf { function ownerOf(uint256 id) external view returns (address); }
/// Never deployed: its creation code is the data of an eth_call that names no contract, so nothing is written on chain.
/// It asks nft.ownerOf for every id from `first` to `last` and answers with one word for each id that one of `holders` has:
/// the holder's place in the list << 32 | the id. An ownerOf that reverts stops the whole call.
contract HeldScan {
    constructor(IOwnerOf nft, uint256 first, uint256 last, address[] memory holders) {
        uint256[] memory found = new uint256[](last - first + 1);
        uint256 n;
        for (uint256 id = first; id <= last; ++id) {
            address owner = nft.ownerOf(id);
            for (uint256 i; i < holders.length; ++i) {
                if (owner == holders[i]) { found[n++] = i << 32 | id; break; }
            }
        }
        assembly ("memory-safe") { return(add(found, 32), mul(n, 32)) }
    }
}
