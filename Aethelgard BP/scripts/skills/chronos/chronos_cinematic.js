// Manages Chronos Stasis camera fades, spectral fog, movement lock recovery,
// audio cues, and the 3D Grand Celestial Horologium (aethelgard:chronos_dial).
export const CHRONOS_DIAL_ID = "aethelgard:chronos_dial";
export const CHRONOS_FOG_ID = "aethelgard_chronos_stasis";

const MOVEMENT_RECOVERY_KEY = "aethelgard:chronos_movement";
const FOG_RECOVERY_KEY = "aethelgard:chronos_fog";

export const CHRONOS_TIMELINE = Object.freeze({
    manaCost: 450,
    castSnapTicks: 24,          // 1.20s cast wind-up synced to chronos_cast_sfx drop
    stasisDurationTicks: 12000, // Full 10 minutes (600s = 12000 ticks) of frozen time
    collapseLeadTicks: 8,       // 0.40s rewind lead-in synced to chronos_shatter_sfx
    castSoundId: "aethelgard.chronos_cast_sfx",
    castSoundVolume: 5.0,
    tickSoundId: "aethelgard.chronos_tick_sfx",
    tickSoundVolume: 3.5,
    shatterSoundId: "aethelgard.chronos_shatter_sfx",
    shatterSoundVolume: 5.0,
    movementCategory: 2,
    dialPreferredHeight: 8.5,
    dialMinHeight: 2.8
});

function valid(entity) {
    try { return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false); }
    catch (e) { return false; }
}

function command(player, text) {
    try { player.runCommand(text); } catch (e) {}
}

export function removeDialEntity(entity) {
    if (!entity) return;
    try { entity.remove(); }
    catch (e) { try { entity.triggerEvent("aethelgard:despawn"); } catch (ignored) {} }
}

export function createChronosCinematic({ world, playLoudSound }) {
    const recoveredOnReload = new Set();

    function computeDialLocation(dimension, origin) {
        let targetY = origin.y + CHRONOS_TIMELINE.dialPreferredHeight;
        try {
            const bx = Math.floor(origin.x), bz = Math.floor(origin.z);
            const baseY = Math.floor(origin.y) + 2;
            const maxCheckY = Math.floor(origin.y + CHRONOS_TIMELINE.dialPreferredHeight + 1);
            for (let y = baseY; y <= maxCheckY; y++) {
                const block = dimension.getBlock({ x: bx, y, z: bz });
                if (block && !block.isAir && !block.isLiquid) {
                    targetY = Math.max(origin.y + CHRONOS_TIMELINE.dialMinHeight, y - 1.35);
                    break;
                }
            }
        } catch (e) {}
        return { x: origin.x, y: targetY, z: origin.z };
    }

    function spawnDial(dimension, origin, manifest = true) {
        let dial = null;
        try {
            const loc = computeDialLocation(dimension, origin);
            dial = dimension.spawnEntity(CHRONOS_DIAL_ID, loc);
            if (!valid(dial)) throw new Error("Dial spawn failed");
            if (manifest) {
                try { dial.playAnimation("animation.aethelgard.chronos_manifest"); } catch (e) {}
            }
            return dial;
        } catch (e) {
            removeDialEntity(dial);
            return null;
        }
    }

    function lockCasterMovement(player) {
        if (!valid(player)) return;
        try {
            const prior = player.inputPermissions.isPermissionCategoryEnabled(CHRONOS_TIMELINE.movementCategory);
            player.setDynamicProperty(MOVEMENT_RECOVERY_KEY, prior);
            player.inputPermissions.setPermissionCategory(CHRONOS_TIMELINE.movementCategory, false);
        } catch (e) {}
    }

    function restoreCasterMovement(player) {
        if (!valid(player)) return false;
        let restored = false;
        try {
            const prior = player.getDynamicProperty(MOVEMENT_RECOVERY_KEY);
            if (typeof prior === "boolean") {
                player.inputPermissions.setPermissionCategory(CHRONOS_TIMELINE.movementCategory, prior);
                player.setDynamicProperty(MOVEMENT_RECOVERY_KEY);
                restored = true;
            }
        } catch (e) {}
        return restored;
    }

    function applyStasisFog(player) {
        if (!valid(player)) return;
        command(player, `fog @s remove ${CHRONOS_FOG_ID}`);
        try { player.setDynamicProperty(FOG_RECOVERY_KEY, true); } catch (e) {}
        command(player, `fog @s push minecraft:fog_soulsand_valley ${CHRONOS_FOG_ID}`);
    }

    function removeStasisFog(player) {
        if (!valid(player)) return false;
        let removed = false;
        try {
            if (player.getDynamicProperty(FOG_RECOVERY_KEY) === true) {
                command(player, `fog @s remove ${CHRONOS_FOG_ID}`);
                player.setDynamicProperty(FOG_RECOVERY_KEY);
                removed = true;
            }
        } catch (e) {
            command(player, `fog @s remove ${CHRONOS_FOG_ID}`);
        }
        return removed;
    }

    function restorePlayerState(player, stopAudio = false) {
        if (!valid(player)) return false;
        const mov = restoreCasterMovement(player);
        const fog = removeStasisFog(player);
        if (stopAudio) {
            command(player, `stopsound @s ${CHRONOS_TIMELINE.castSoundId}`);
            command(player, `stopsound @s ${CHRONOS_TIMELINE.tickSoundId}`);
            command(player, `stopsound @s ${CHRONOS_TIMELINE.shatterSoundId}`);
        }
        return mov || fog;
    }

    function playSnapFlash(player) {
        try {
            player.camera.fade({
                fadeColor: { red: 0.68, green: 0.95, blue: 1.0 },
                fadeTime: { fadeInTime: 0.05, holdTime: 0.05, fadeOutTime: 0.28 }
            });
        } catch (e) {}
        command(player, "camerashake add @s 0.22 0.45 rotational");
    }

    function playResumeFlash(player) {
        try {
            player.camera.fade({
                fadeColor: { red: 0.88, green: 0.97, blue: 1.0 },
                fadeTime: { fadeInTime: 0.04, holdTime: 0.04, fadeOutTime: 0.24 }
            });
        } catch (e) {}
        command(player, "camerashake add @s 0.24 0.4 positional");
    }

    function playCastAudio(player) {
        playLoudSound(player, CHRONOS_TIMELINE.castSoundId, player.location, 1.0, 1, CHRONOS_TIMELINE.castSoundVolume);
        playLoudSound(player, "beacon.activate", player.location, 0.75, 1);
    }

    function playCountdownTick(player, origin, pitch = 1.0) {
        playLoudSound(player, CHRONOS_TIMELINE.tickSoundId, origin, pitch, 1, CHRONOS_TIMELINE.tickSoundVolume);
    }

    function triggerCollapseCue(player, dial, origin) {
        if (valid(dial)) {
            try { dial.playAnimation("animation.aethelgard.chronos_collapse"); } catch (e) {}
        }
        playLoudSound(player, CHRONOS_TIMELINE.shatterSoundId, origin, 1.0, 1, CHRONOS_TIMELINE.shatterSoundVolume);
    }

    function cleanOrphans(ownedDialIds = new Set()) {
        for (const player of world.getAllPlayers()) {
            if (restorePlayerState(player, false)) recoveredOnReload.add(player.id);
        }
        for (const dimId of ["overworld", "nether", "the_end"]) {
            try {
                const entities = world.getDimension(dimId).getEntities({ type: CHRONOS_DIAL_ID });
                for (const ent of entities) {
                    if (!ownedDialIds.has(ent.id)) removeDialEntity(ent);
                }
            } catch (e) {}
        }
    }

    function consumeReloadRecovery(playerId) {
        return recoveredOnReload.delete(playerId);
    }

    return {
        spawnDial,
        lockCasterMovement,
        restoreCasterMovement,
        applyStasisFog,
        removeStasisFog,
        restorePlayerState,
        playSnapFlash,
        playResumeFlash,
        playCastAudio,
        playCountdownTick,
        triggerCollapseCue,
        cleanOrphans,
        consumeReloadRecovery
    };
}
