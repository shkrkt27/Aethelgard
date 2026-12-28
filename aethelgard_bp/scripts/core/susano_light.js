import { EquipmentSlot, world } from "@minecraft/server";
import { SUSANO_SWORD as SWORD, SUSANO_TSUKUMO as TSUKUMO } from "./susano_durability.js";
import { countSusanoArmorPieces } from "../skills/susano/susano_armor.js";

export const SUSANO_LIGHT = "minecraft:light_block_15";
const AIR = "minecraft:air";
const PREFIX = "aethelgard:susano_light/";
const offsets = [
    [0, 0, 0],
    [0, 1, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0, -1, 0]
];
const owned = new Map();
const deferred = new Set();
let previous = new Set();
let spare = new Set();
let initialized = false;

function locate(dimension, position) {
    try {
        return dimension.getBlock(position);
    } catch {
        return undefined;
    } // Outside world bounds or an unloaded chunk.
}

function requestLight(player, wanted) {
    if ((player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0) return;
    const stack = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
    if (stack?.typeId !== SWORD && stack?.typeId !== TSUKUMO && countSusanoArmorPieces(player) === 0) return;
    const dimension = player.dimension;
    const head = player.getHeadLocation();
    const x = Math.floor(head.x),
        y = Math.floor(head.y),
        z = Math.floor(head.z);
    const prefix = PREFIX + dimension.id + "/";
    for (const [dx, dy, dz] of offsets) {
        const position = { x: x + dx, y: y + dy, z: z + dz };
        const key = prefix + position.x + "/" + position.y + "/" + position.z;
        const block = locate(dimension, position);
        if (!block) continue;
        if (block.typeId === AIR) {
            // Record ownership first so script reloads can recover a placed light.
            const record = { dimensionId: dimension.id, position };
            if (!owned.has(key)) {
                world.setDynamicProperty(key, JSON.stringify(record));
                owned.set(key, record);
                deferred.add(key);
            }
            block.setType(SUSANO_LIGHT);
        } else if (block.typeId !== SUSANO_LIGHT || !owned.has(key)) {
            continue;
        }
        wanted.add(key);
        deferred.delete(key);
        return;
    }
}

function release(key) {
    const { dimensionId, position } = owned.get(key);
    try {
        const block = locate(world.getDimension(dimensionId), position);
        if (!block) return false;
        if (block.typeId === SUSANO_LIGHT) block.setType(AIR);
        world.setDynamicProperty(key, undefined);
        owned.delete(key);
        return true;
    } catch {
        return false;
    }
}

export function updateSusanoLight(players) {
    if (!initialized) {
        for (const key of world.getDynamicPropertyIds()) {
            if (!key.startsWith(PREFIX)) continue;
            const json = world.getDynamicProperty(key);
            if (typeof json !== "string") continue;
            try {
                const record = JSON.parse(json);
                if (!record?.dimensionId || !record?.position) continue;
                owned.set(key, record);
            } catch {
                continue;
            }
            deferred.add(key);
        }
        initialized = true;
    }
    const wanted = spare;
    wanted.clear();
    for (const player of players) {
        try {
            requestLight(player, wanted);
        } catch {
            /* Player or chunk became unavailable. */
        }
    }
    for (const key of previous) {
        if (!wanted.has(key) && !release(key)) deferred.add(key);
    }
    spare = previous;
    previous = wanted;

    // Retry a bounded number of unloaded positions in round-robin order.
    const budget = Math.min(4, deferred.size);
    for (let i = 0; i < budget; i++) {
        const key = deferred.values().next().value;
        deferred.delete(key);
        if (!release(key)) deferred.add(key);
    }
}
