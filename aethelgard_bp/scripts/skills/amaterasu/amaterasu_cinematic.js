import { isEntityValid as valid } from "../../core/entity_utils.js";
import { SPELL_COST } from "../../core/mana.js";
import { notifyInsufficientMana, SKILL_NAMES } from "../../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../../core/spell_audio.js";
import { AMATERASU_SHOCKWAVE } from "./amaterasu_shockwave.js";

const AMATERASU_FOG_ID = "aethelgard_amaterasu_ultimate";
const AMATERASU_FOG_PRESET = "aethelgard:fog_amaterasu_crimson";
const RECOVERY_KEY = "aethelgard:amaterasu_movement";
const FOG_RECOVERY_KEY = "aethelgard:amaterasu_fog";
const POSE_CONTROLLER = "controller.animation.aethelgard.amaterasu_pose";
const RELEASE_POSE = "animation.player.attack.positions";
const AUDIO_SECONDS = 5.03873;
const VOICE_AT = 30;
// Local audio alignment estimates the final syllable at 2.92 seconds.
// Preserve the accepted ignition cue for the original voice recording.
const SPOKEN_CUE_END_SECONDS = 2.92;
const RELEASE_AT = VOICE_AT + Math.ceil(SPOKEN_CUE_END_SECONDS * 20) + 2;
const AMATERASU_CINEMATIC = Object.freeze({
    manaCost: SPELL_COST.amaterasu,
    voiceAt: VOICE_AT,
    releaseAt: RELEASE_AT,
    // The red fade lasts 0.44s. The caster's wave starts after it has cleared.
    shockwaveAt: RELEASE_AT + 10,
    // Keep the fog's short afterglow, then restore the player's own input state.
    endAt: VOICE_AT + Math.ceil(AUDIO_SECONDS * 20) + 30,
    voiceId: "aethelgard.amaterasu_voice",
    castSoundId: "aethelgard.amaterasu_cast_sfx",
    castAnimation: "animation.aethelgard.amaterasu_cast",
    movementCategory: 2
});

function command(player, text) {
    try {
        player.runCommand(text);
    } catch {}
}

function playPose(player, animation, stopExpression) {
    try {
        player.playAnimation(animation, {
            controller: POSE_CONTROLLER,
            nextState: "none",
            stopExpression,
            blendOutTime: 0.15
        });
    } catch {
        /* The cast can still resolve. */
    }
}

export function createAmaterasuCinematic({ world, manaPool, activeCasting, ignite, shockwave }) {
    const scenes = new Map(),
        recoveredOnReload = new Set();
    world.afterEvents.playerLeave.subscribe(({ playerId }) => recoveredOnReload.delete(playerId));

    function flash(player) {
        try {
            player.camera.fade({
                fadeColor: { red: 0.55, green: 0, blue: 0.015 },
                fadeTime: { fadeInTime: 0.08, holdTime: 0.06, fadeOutTime: 0.3 }
            });
        } catch {}
    }

    function restorePlayer(player) {
        if (!valid(player)) return false;
        let restored = false;
        try {
            const prior = player.getDynamicProperty(RECOVERY_KEY);
            if (player.getDynamicProperty(FOG_RECOVERY_KEY) === true || typeof prior === "boolean") {
                command(player, `fog @s remove ${AMATERASU_FOG_ID}`);
                player.setDynamicProperty(FOG_RECOVERY_KEY);
            }
            if (typeof prior === "boolean") {
                player.inputPermissions.setPermissionCategory(AMATERASU_CINEMATIC.movementCategory, prior);
                player.setDynamicProperty(RECOVERY_KEY);
                restored = true;
            }
        } catch {}
        return restored;
    }

    function finish(playerId, interrupted = false) {
        const scene = scenes.get(playerId);
        if (!scene) return false;
        scenes.delete(playerId);
        activeCasting.delete(playerId);
        const player = scene.player;
        const restored = restorePlayer(player);
        if (valid(player)) {
            if (interrupted) {
                command(player, `stopsound @s ${AMATERASU_CINEMATIC.voiceId}`);
                command(player, `stopsound @s ${AMATERASU_CINEMATIC.castSoundId}`);
                playPose(player, RELEASE_POSE, "1");
            } else {
                try {
                    player.addEffect("blindness", 100, { amplifier: 0, showParticles: false });
                } catch {}
            }
        }
        return restored;
    }

    function start(player, snapshot) {
        if (
            !snapshot ||
            !valid(player) ||
            scenes.has(player.id) ||
            activeCasting.has(player.id) ||
            snapshot.playerId !== player.id
        )
            return false;
        let health, before, fullHealth, mana;
        try {
            if (player.dimension.id !== snapshot.dimensionId) return false;
            health = player.getComponent("minecraft:health");
            before = health?.currentValue;
            fullHealth = health?.effectiveMax;
            if (!(before > 0) || !Number.isFinite(fullHealth)) return false;
            mana = manaPool.get(player);
        } catch (e) {
            return false;
        }
        if (!(mana >= AMATERASU_CINEMATIC.manaCost)) {
            notifyInsufficientMana(player, SKILL_NAMES.amaterasu, AMATERASU_CINEMATIC.manaCost);
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }
        if (before < fullHealth) {
            if (!manaPool.spend(player, AMATERASU_CINEMATIC.manaCost)) return false;
            try {
                if (player.kill()) return true;
            } catch {
                /* The player's state changed before the sacrifice could apply. */
            }
            manaPool.regenerate(player, AMATERASU_CINEMATIC.manaCost);
            return false;
        }
        try {
            if (health.setCurrentValue(1) === false) return false;
        } catch (e) {
            return false;
        }
        if (!manaPool.spend(player, AMATERASU_CINEMATIC.manaCost)) {
            try {
                health.setCurrentValue(before);
            } catch {}
            return false;
        }
        try {
            player.removeEffect("absorption");
        } catch {
            /* No absorption to remove. */
        }
        const scene = { player, snapshot, age: 0, released: false };
        scenes.set(player.id, scene);
        activeCasting.add(player.id);
        try {
            const previous = player.inputPermissions.isPermissionCategoryEnabled(AMATERASU_CINEMATIC.movementCategory);
            player.setDynamicProperty(RECOVERY_KEY, previous);
            player.inputPermissions.setPermissionCategory(AMATERASU_CINEMATIC.movementCategory, false);
        } catch {}
        // A single clip raises the hand, holds through ignition, and lowers it
        // before the input lock ends. Both perspectives share the same clock.
        command(player, `fog @s remove ${AMATERASU_FOG_ID}`);
        try {
            player.setDynamicProperty(FOG_RECOVERY_KEY, true);
        } catch {}
        command(player, `fog @s push ${AMATERASU_FOG_PRESET} ${AMATERASU_FOG_ID}`);
        playPose(
            player,
            AMATERASU_CINEMATIC.castAnimation,
            `!q.is_alive || q.state_time >= ${AMATERASU_CINEMATIC.endAt / 20}`
        );
        playSoundAt(player.dimension, AMATERASU_CINEMATIC.castSoundId, player.location);
        return true;
    }

    function update(online) {
        if (!scenes.size) return;

        for (const [id, scene] of scenes) {
            const player = online.get(id);
            try {
                if (
                    !valid(player) ||
                    player.dimension.id !== scene.snapshot.dimensionId ||
                    !(player.getComponent("minecraft:health")?.currentValue > 0)
                ) {
                    finish(id, true);
                    continue;
                }
                scene.age++;
                if (scene.age >= AMATERASU_CINEMATIC.endAt) {
                    finish(id);
                    continue;
                }
                if (scene.age === AMATERASU_CINEMATIC.voiceAt) {
                    playSoundAt(player.dimension, AMATERASU_CINEMATIC.voiceId, player.location);
                }
                if (scene.age === AMATERASU_CINEMATIC.releaseAt) {
                    scene.released = true;
                    ignite(player, scene.snapshot);
                    flash(player);
                    command(player, "camerashake add @s 0.06 0.4 rotational");
                    playSoundAt(player.dimension, "mob.blaze.shoot", player.location, { pitch: 0.6 });
                }
                const waveAge = scene.age - AMATERASU_CINEMATIC.shockwaveAt;
                if (scene.released && waveAge >= 0 && waveAge <= AMATERASU_SHOCKWAVE.durationTicks) {
                    try {
                        // Emit from the player's current body after the flash,
                        // even when falling. A released wave has a fixed origin.
                        if (!scene.waveOrigin)
                            scene.waveOrigin = {
                                x: player.location.x,
                                y: player.location.y + 0.8,
                                z: player.location.z
                            };
                        shockwave(player.dimension, scene.waveOrigin, waveAge);
                    } catch {}
                }
            } catch (e) {
                finish(id, true);
            }
        }
    }

    function resetPlayer(player) {
        const ended = finish(player.id, true),
            restored = restorePlayer(player);
        const recovered = recoveredOnReload.delete(player.id);
        return ended || restored || recovered;
    }
    function cleanOrphans() {
        for (const player of world.getAllPlayers()) {
            if (!scenes.has(player.id) && restorePlayer(player)) recoveredOnReload.add(player.id);
        }
    }
    return { start, update, cancel: finish, resetPlayer, cleanOrphans };
}
