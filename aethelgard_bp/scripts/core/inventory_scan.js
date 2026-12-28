import { system } from "@minecraft/server";
import { CATALYST_ID } from "./catalyst.js";
import { isEntityValid, removeEntitySafe } from "./entity_utils.js";
import { isSusanoArmorId } from "../skills/susano/susano_armor.js";
import { SUSANO_TSUKUMO } from "./susano_durability.js";
import { COMMAND_BLOCKS } from "./mana.js";

// Only slot numbers are shared. Never keep live ItemStack or Container handles here.
// A recovery that moves slot zero invalidates this view for the rest of the pass.
export function createInventoryScan() {
    const armor = [];
    const needles = [];
    return {
        armor,
        needles,
        valid: false,
        hasCommand: false,
        reset() {
            armor.length = needles.length = 0;
            this.hasCommand = this.valid = false;
        },
        record(slot, type) {
            if (type === SUSANO_TSUKUMO) needles.push(slot);
            else if (isSusanoArmorId(type)) armor.push(slot);
            else if (COMMAND_BLOCKS.has(type)) this.hasCommand = true;
        }
    };
}

// Armor and needles are checked immediately and again after one tick.
// The catalyst retains its original one-tick delay and kill semantics.
function checkDrop(entity, delayed) {
    if (!isEntityValid(entity)) return;
    try {
        const type = entity.getComponent("minecraft:item")?.itemStack?.typeId;
        if (isSusanoArmorId(type)) {
            try {
                entity.remove();
            } catch {
                entity.kill();
            }
        } else if (type === SUSANO_TSUKUMO) {
            removeEntitySafe(entity);
        } else if (delayed && type === CATALYST_ID) {
            entity.kill();
        }
    } catch {
        /* The pickup may no longer be available. */
    }
}

export function handleItemSpawn({ entity }) {
    if (entity?.typeId !== "minecraft:item") return;
    checkDrop(entity, false);
    if (isEntityValid(entity)) system.runTimeout(() => checkDrop(entity, true), 1);
}
