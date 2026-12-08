import { EquipmentSlot } from "@minecraft/server";

export const SUSANO_SWORD = "aethelgard:susano_sword";
const SPENT = "aethelgard:susano_spent";

export function takeSusanoWear(player, cost) {
    const slot = player.getComponent("minecraft:equippable")?.getEquipmentSlot(EquipmentSlot.Mainhand);
    const item = slot?.getItem();
    if (item?.typeId !== SUSANO_SWORD || item.getDynamicProperty(SPENT)) return;
    const durability = item.getComponent("minecraft:durability");
    const next = durability.damage + cost;
    const spent = next >= durability.maxDurability;
    // Keep the final swing visible until impact/recovery; the marked sword cannot start another.
    durability.damage = Math.min(next, durability.maxDurability - 1);
    if (spent) item.setDynamicProperty(SPENT, true);
    slot.setItem(item);
    return spent;
}

export function removeSpentSusano(player) {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return;
    for (let slot = 0; slot < inventory.size; slot++) {
        const item = inventory.getItem(slot);
        if (item?.typeId === SUSANO_SWORD && item.getDynamicProperty(SPENT)) {
            inventory.setItem(slot, undefined);
            try { player.playSound("random.break"); } catch { /* Player is leaving. */ }
        }
    }
}

export function susanoDurabilityHud(slot) {
    if (!slot?.hasItem() || slot.typeId !== SUSANO_SWORD) return "";
    const item = slot.getItem();
    const durability = item.getComponent("minecraft:durability");
    const remaining = item.getDynamicProperty(SPENT) ? 0 : durability.maxDurability - durability.damage;
    return `§f[Susano'o] D ${remaining}/${durability.maxDurability}`;
}
