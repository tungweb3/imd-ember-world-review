// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;
interface IOwnerOf { function ownerOf(uint256 id) external view returns (address); }
/// Never deployed: its creation code is the data of an eth_call that names no contract, so nothing is written on chain.
/// It asks nft.ownerOf for every id from `first` to `last` and answers with one word for each id that one of `holders` has:
/// the holder's place in the list << 32 | the id. An ownerOf that reverts stops the whole call.
/// `holders` must be in ascending order without repeats: each owner is looked up by halving the list, so 100 holders cost
/// about as much as one (Swarm 42b22f94, finding 3). In a list out of order an owner can be missed, never mistaken.
contract HeldScan {
    constructor(IOwnerOf nft, uint256 first, uint256 last, address[] memory holders) {
        uint256[] memory found = new uint256[](last - first + 1);
        uint256 n;
        for (uint256 id = first; id <= last; ++id) {
            address owner = nft.ownerOf(id);
            uint256 low;
            uint256 high = holders.length;
            // Both stay within 0..holders.length, so neither the sums nor the read can leave their range.
            unchecked {
                while (low < high) {
                    uint256 middle = (low + high) >> 1;
                    address holder;
                    assembly ("memory-safe") { holder := mload(add(add(holders, 32), shl(5, middle))) }
                    if (holder < owner) low = middle + 1;
                    else high = middle;
                }
            }
            if (low < holders.length && holders[low] == owner) found[n++] = low << 32 | id;
        }
        assembly ("memory-safe") { return(add(found, 32), mul(n, 32)) }
    }
}
