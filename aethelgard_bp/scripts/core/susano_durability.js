import { EquipmentSlot } from "@minecraft/server";
import { playSoundFor } from "./spell_audio.js";

export const SUSANO_SWORD = "aethelgard:susano_sword";
export const SUSANO_TSUKUMO = "aethelgard:susano_tsukumo";
const SPENT = "aethelgard:susano_spent";

export function takeSusanoWear(player, cost) {
    const slot = player.getComponent("minecraft:equippable")?.getEquipmentSlot(EquipmentSlot.Mainhand);
    const item = slot?.getItem();
    if (item?.typeId !== SUSANO_SWORD || item.getDynamicProperty(SPENT)) return;
    const durability = item.getComponent("minecraft:durability");
    if (!durability) return false;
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
            playSoundFor(player, "random.break");
        }
    }
}

export function getSusanoDurability(item) {
    const durability = item?.getComponent("minecraft:durability");
    if (!durability) return undefined;
    return item.getDynamicProperty(SPENT) ? 0 : Math.max(0, durability.maxDurability - durability.damage);
}
