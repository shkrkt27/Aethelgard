import { CATALYST_ID } from "./catalyst.js";

export const MAX_MANA = 1000;
export const BOUNDARY_MANA_PER_SECOND = 10;
export const SPELL_COST = Object.freeze({
    fireCharge: 7,
    explosion: 400,
    solarBeam: 200,
    echoesOfRuin: 150,
    amaterasu: 400,
    gravitationPull: 70,
    susano: 1000
});
const COMMAND_BLOCKS = new Set([
    "minecraft:command_block",
    "minecraft:chain_command_block",
    "minecraft:repeating_command_block"
]);

const playerCmdBlockSlot = new Map();

// Read live equipment/inventory on every use so the gate works immediately,
// including a cast made at zero mana before the next world tick.
export function hasUnlimitedMana(player) {
    try {
        const equipment = player.getComponent("minecraft:equippable");
        if (equipment?.getEquipment("Mainhand")?.typeId !== CATALYST_ID) return false;
        const inventory = player.getComponent("minecraft:inventory")?.container;
        if (!inventory) return false;
        const size = inventory.size;
        const cachedSlot = playerCmdBlockSlot.get(player.id);
        if (cachedSlot !== undefined && cachedSlot >= 0 && cachedSlot < size) {
            if (COMMAND_BLOCKS.has(inventory.getItem(cachedSlot)?.typeId)) return true;
        }
        for (let slot = 0; slot < size; slot++) {
            if (slot === cachedSlot) continue;
            if (COMMAND_BLOCKS.has(inventory.getItem(slot)?.typeId)) {
                playerCmdBlockSlot.set(player.id, slot);
                return true;
            }
        }
        playerCmdBlockSlot.delete(player.id);
    } catch (e) {}
    return false;
}

export function createManaPool(playerMana) {
    function get(player) {
        if (hasUnlimitedMana(player) || !playerMana.has(player.id)) playerMana.set(player.id, MAX_MANA);
        return playerMana.get(player.id);
    }
    function spend(player, amount) {
        const unlimited = hasUnlimitedMana(player);
        const current = unlimited ? MAX_MANA : (playerMana.get(player.id) ?? MAX_MANA);
        if (current < amount) return false;
        playerMana.set(player.id, unlimited ? MAX_MANA : current - amount);
        return true;
    }
    function regenerate(player, amount) {
        const next = Math.min(MAX_MANA, get(player) + amount);
        playerMana.set(player.id, next);
        return next;
    }
    function forget(playerId) {
        playerMana.delete(playerId);
        playerCmdBlockSlot.delete(playerId);
    }
    return { get, spend, regenerate, forget };
}

export const manaPool = createManaPool(new Map());
