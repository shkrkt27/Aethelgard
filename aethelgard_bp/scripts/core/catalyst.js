import { EquipmentSlot, ItemLockMode, ItemStack } from "@minecraft/server";

export const CATALYST_ID = "arcane:spell_catalyst";
export const SOULBOUND_TAG = "soulbound_arcane";
const CATALYST_SLOT = 0;

function placeRecoveredCatalyst(player, inventory, catalyst) {
    const emptySlot = inventory.firstEmptySlot();
    if (emptySlot !== undefined) {
        if (emptySlot !== CATALYST_SLOT) inventory.swapItems(CATALYST_SLOT, emptySlot, inventory);
        inventory.setItem(CATALYST_SLOT, catalyst);
        return;
    }

    // When no slot is available, preserve the displaced stack at the player's feet.
    const displaced = inventory.getItem(CATALYST_SLOT);
    const { x, y, z } = player.location;
    const drop = player.dimension.spawnItem(displaced, { x, y: y + 0.5, z });
    try {
        inventory.setItem(CATALYST_SLOT, catalyst);
    } catch (error) {
        drop.remove();
        throw error;
    }
}

export function enforceCatalyst(player, scan = undefined) {
    scan?.reset();
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return;

    let catalyst, sourceSlot;
    let duplicateSlots;
    const size = inventory.size;
    // Stop after the last occupied slot, including partially filled inventories.
    let remaining = size - (inventory.emptySlotsCount ?? 0);
    for (let slot = CATALYST_SLOT; slot < size && remaining > 0; slot++) {
        const item = inventory.getItem(slot);
        if (!item) continue;
        remaining--;
        if (item.typeId !== CATALYST_ID) {
            scan?.record(slot, item.typeId);
            continue;
        }
        if (catalyst) (duplicateSlots ??= []).push(slot);
        else {
            catalyst = item;
            sourceSlot = slot;
        }
    }

    const equipment = player.getComponent("minecraft:equippable");
    const offhand = equipment?.getEquipment(EquipmentSlot.Offhand);
    const hasOffhandCatalyst = offhand?.typeId === CATALYST_ID;
    const soulbound = player.hasTag(SOULBOUND_TAG);
    // No rearrangement of non-catalyst slots in these two cases.
    if (scan) scan.valid = sourceSlot === CATALYST_SLOT || (!catalyst && !hasOffhandCatalyst && !soulbound);
    if (!catalyst && !hasOffhandCatalyst && !soulbound) return;

    catalyst ??= hasOffhandCatalyst ? offhand : new ItemStack(CATALYST_ID, 1);
    const needsUpdate = catalyst.amount !== 1 || catalyst.lockMode !== ItemLockMode.slot || !catalyst.keepOnDeath;
    if (needsUpdate) {
        catalyst.amount = 1;
        catalyst.lockMode = ItemLockMode.slot;
        catalyst.keepOnDeath = true;
    }

    if (sourceSlot === undefined) {
        placeRecoveredCatalyst(player, inventory, catalyst);
    } else {
        if (sourceSlot !== CATALYST_SLOT) inventory.swapItems(sourceSlot, CATALYST_SLOT, inventory);
        if (needsUpdate) inventory.setItem(CATALYST_SLOT, catalyst);
    }

    // Keep one secured copy before removing the extras.
    if (duplicateSlots) for (const slot of duplicateSlots) inventory.setItem(slot, undefined);
    if (hasOffhandCatalyst) equipment.setEquipment(EquipmentSlot.Offhand, undefined);
    if (!soulbound) player.addTag(SOULBOUND_TAG);
}
