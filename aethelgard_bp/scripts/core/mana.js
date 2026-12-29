import { CATALYST_ID } from "./catalyst.js";

const MAX_MANA = 1000;
export const BOUNDARY_MANA_PER_SECOND = 10;
export const SPELL_COST = Object.freeze({
    fireCharge: 7,
    explosion: 400,
    solarBeam: 200,
    echoesOfRuin: 150,
    amaterasu: 400,
    chronosStasis: 350,
    gravitationPull: 50,
    astralTeleport: 30,
    susano: 1000
});
export const COMMAND_BLOCKS = new Set([
    "minecraft:command_block",
    "minecraft:chain_command_block",
    "minecraft:repeating_command_block"
]);

const playerCmdBlockSlot = new Map();

// Read live equipment/inventory on every use so the gate works immediately,
// including a cast made at zero mana before the next world tick.
function hasUnlimitedMana(player, scan = undefined) {
    try {
        const equipment = player.getComponent("minecraft:equippable");
        if (equipment?.getEquipment("Mainhand")?.typeId !== CATALYST_ID) return false;
        if (scan?.valid) return scan.hasCommand;
        const inventory = player.getComponent("minecraft:inventory")?.container;
        if (!inventory) return false;
        const size = inventory.size;
        const cachedSlot = playerCmdBlockSlot.get(player.id);
        if (cachedSlot !== undefined && cachedSlot >= 0 && cachedSlot < size) {
            if (COMMAND_BLOCKS.has(inventory.getItem(cachedSlot)?.typeId)) return true;
        }
        let remaining = size - (inventory.emptySlotsCount ?? 0);
        for (let slot = 0; slot < size && remaining > 0; slot++) {
            const item = inventory.getItem(slot);
            if (!item) continue;
            remaining--;
            if (COMMAND_BLOCKS.has(item.typeId)) {
                playerCmdBlockSlot.set(player.id, slot);
                return true;
            }
        }
        playerCmdBlockSlot.delete(player.id);
    } catch {}
    return false;
}

function createManaPool(playerMana) {
    function get(player, scan = undefined) {
        const id = player.id;
        const value = playerMana.get(id);
        if (value === MAX_MANA) return MAX_MANA;
        if (value !== undefined && !hasUnlimitedMana(player, scan)) return value;
        playerMana.set(id, MAX_MANA);
        return MAX_MANA;
    }
    function spend(player, amount, scan = undefined) {
        const unlimited = hasUnlimitedMana(player, scan);
        const current = unlimited ? MAX_MANA : (playerMana.get(player.id) ?? MAX_MANA);
        if (current < amount) return false;
        playerMana.set(player.id, unlimited ? MAX_MANA : current - amount);
        return true;
    }
    function regenerate(player, amount, scan = undefined) {
        const next = Math.min(MAX_MANA, get(player, scan) + amount);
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
