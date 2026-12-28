import { isEntityValid } from "./core/entity_utils.js";
import { enforceSusanoLock, updateSusanoCombos, updateSusanoGrip } from "./skills/susano/susano_sword.js";
import { enforceSusanoArmorProtection } from "./skills/susano/susano_armor.js";
import { createWaraxe } from "./weapons/feixiao/feixiao_waraxe.js";
import { recoverTempestCamera } from "./weapons/feixiao/feixiao_effects.js";
import { createWaraxeEffects } from "./weapons/feixiao/feixiao_waraxe_fx.js";
import { createIrontalon } from "./weapons/feixiao/feixiao_irontalon.js";
import { createIrontalonEffects } from "./weapons/feixiao/feixiao_irontalon_fx.js";
import { createPassingTempest } from "./weapons/feixiao/feixiao_passing_tempest.js";
import { createPassingTempestEffects } from "./weapons/feixiao/feixiao_passing_tempest_fx.js";
import { createHeavenBinds } from "./weapons/feixiao/feixiao_heaven_binds.js";
import { createHeavenBindsEffects } from "./weapons/feixiao/feixiao_heaven_binds_fx.js";
import { createTempestControls } from "./weapons/feixiao/feixiao_controls.js";
import { updateFeixiaoDash } from "./weapons/feixiao/feixiao_dash.js";
import { createSafeguard } from "./weapons/feixiao/feixiao_safeguard.js";
import {
    cleanFeixiaoOrphans,
    FEIXIAO_GUNBLADES,
    handleFeixiaoComboInput,
    holdingFeixiaoGunblades,
    isValidCombatTarget,
    updateFeixiaoCombos,
    updateFeixiaoGrip
} from "./weapons/feixiao/feixiao_gunblades.js";
import {
    cleanTsukumoOrphans,
    enforceTsukumoInventory,
    enforceTsukumoLock,
    getTsukumoReserve,
    SUSANO_TSUKUMO,
    updateTsukumo,
    updateTsukumoGrip
} from "./skills/susano/susano_tsukumo.js";
import {
    world,
    system,
    MolangVariableMap,
    EnchantmentTypes,
    EquipmentSlot,
    ItemLockMode,
    ItemStack
} from "@minecraft/server";
import { activeCasting } from "./core/active_casting.js";
import { CATALYST_ID, enforceCatalyst, SOULBOUND_TAG } from "./core/catalyst.js";
import { createEchoesOfRuin } from "./skills/echoes_of_ruin.js";
import { createExplosion } from "./skills/explosion/explosion.js";
import { igniteFireSafe } from "./core/fire_impact.js";
import { createFireCharge } from "./skills/fire_charge.js";
import { manaPool } from "./core/mana.js";
import { updateSusanoLight } from "./core/susano_light.js";
import { createInventoryScan, handleItemSpawn } from "./core/inventory_scan.js";
import { playSoundFor } from "./core/spell_audio.js";
import { applySkillMeleeHit } from "./core/melee_damage.js";
import { SUSANO_SWORD, getSusanoDurability } from "./core/susano_durability.js";
import { createAmaterasu } from "./skills/amaterasu/amaterasu.js";
import { createSafeTeleport } from "./core/safe_teleport.js";
import { createChronosStasis } from "./skills/chronos/chronos_stasis.js";
import { createSpellWheel, SPELL_WHEEL_SKILLS } from "./ui/spell_wheel.js";
import { createGravitationPull } from "./skills/gravitation/gravitation_pull.js";
import { createAbsoluteBoundary } from "./skills/absolute_boundary.js";
import { isHelperEntity } from "./core/helper_entities.js";
import { createTargetSelector } from "./core/target_selector.js";
import { createSolarBeam, cleanSolarCircleOrphans } from "./skills/solar/solar_beam.js";

// ========================================================
// KONSTANTA GLOBAL & VARIABEL STATIS (OPTIMASI MEMORI)
// ========================================================
const TWO_PI = Math.PI * 2;
const TELEPORT_CHARGE_TICKS = 40;

// ========================================================
// MANAJEMEN STATUS INTERNAL & INSTANCE SKILL
// ========================================================
const online = new Map();
const inventoryScan = createInventoryScan();
const playerActiveSkill = new Map();

const playerSneakTime = new Map();

let globalTick = 0;

function buildUnitRing(count) {
    const cos = new Float64Array(count);
    const sin = new Float64Array(count);
    for (let i = 0; i < count; i++) {
        const a = (i * TWO_PI) / count;
        cos[i] = Math.cos(a);
        sin[i] = Math.sin(a);
    }
    return { count, cos, sin };
}

// ========================================================
// HELPER FUNCTIONS (Anti-Crash & Caching)
// ========================================================
function spawnParticleSafe(dim, particleId, loc, variables) {
    try {
        dim.spawnParticle(particleId, loc, variables);
    } catch {}
}

function getEntitiesSafe(dim, loc, maxDist) {
    try {
        return dim.getEntities({ location: loc, maxDistance: maxDist });
    } catch (e) {
        try {
            return dim.getEntities({ location: loc, maxDistance: Math.max(1, maxDist / 2) });
        } catch (ex) {
            return [];
        }
    }
}

function getObservationZones(players) {
    const zones = [];
    for (const player of players) {
        try {
            if (
                !isEntityValid(player) ||
                (player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0 ||
                !targetSelector.hasCatalyst(player)
            )
                continue;
            const heldId = player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId;
            let radius = 32;
            if (heldId === CATALYST_ID) radius = 100;
            else if (echoesOfRuin.isActive(player.id)) radius = 48;
            zones.push({ dimension: player.dimension, origin: player.location, radius });
        } catch {}
    }
    try {
        for (const zone of chronosStasis.getObservationZones()) zones.push(zone);
    } catch {}
    return zones;
}

const targetSelector = createTargetSelector({ world, isHelperEntity, getObservationZones });

const solarBeam = createSolarBeam({ isHelperEntity, spawnParticleSafe, getEntitiesSafe });
const fireCharge = createFireCharge({
    world,
    manaPool,
    activeCasting,
    isHelperEntity,
    spawnParticleSafe,
    igniteFireSafe,
    applySkillMeleeHit
});
const echoesOfRuin = createEchoesOfRuin({
    world,
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    igniteFireSafe
});
const explosion = createExplosion({ manaPool, spawnParticleSafe, getEntitiesSafe, isHelperEntity, buildUnitRing });
const amaterasu = createAmaterasu({
    world,
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    MolangVariableMap
});
const safeTeleport = createSafeTeleport({ world, manaPool, activeCasting, spawnParticleSafe });
const chronosStasis = createChronosStasis({
    world,
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    getEntitiesSafe,
    MolangVariableMap
});
const gravitationPull = createGravitationPull({
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    isFrozenEntity: entityId => chronosStasis.isFrozenEntity(entityId)
});
const absoluteBoundary = createAbsoluteBoundary({
    manaPool,
    getEntitiesSafe,
    isHelperEntity,
    spawnParticleSafe,
    isChronosFrozen: entityId => chronosStasis.isFrozenEntity(entityId),
    isGravitationPulling: (playerId, entityId) => gravitationPull.isPullingTarget(playerId, entityId),
    buildUnitRing
});

// Refresh unchanged text before the action bar expires. A failed write is retried.
const HUD_REFRESH_TICKS = 10;
const hudState = new Map();
function publishHud(player, text) {
    const now = system.currentTick;
    const id = player.id;
    const previous = hudState.get(id);
    if (previous?.text === text && now - previous.tick < HUD_REFRESH_TICKS) return;
    try {
        player.onScreenDisplay.setActionBar(text);
        if (previous) {
            previous.text = text;
            previous.tick = now;
        } else hudState.set(id, { text, tick: now });
    } catch {
        /* Player display not ready. */
    }
}

function formatHudValue(label, value) {
    return `§f${label} ${value}`;
}

function renderPlayerHud(
    player,
    sneakTicks = playerSneakTime.get(player.id) || 0,
    mainhand = player.getComponent("minecraft:equippable")?.getEquipmentSlot(EquipmentSlot.Mainhand),
    scan = undefined
) {
    const heldType = mainhand?.hasItem() ? mainhand.typeId : undefined;
    if (heldType === FEIXIAO_GUNBLADES) {
        const tick = system.currentTick;
        publishHud(player, tempestControls.hud(player.id, tick));
        return;
    }
    if (heldType !== SUSANO_SWORD && heldType !== SUSANO_TSUKUMO && !player.hasTag(SOULBOUND_TAG)) {
        hudState.delete(player.id);
        return;
    }

    const playerId = player.id;
    const skill = SPELL_WHEEL_SKILLS[playerActiveSkill.get(playerId)] ?? SPELL_WHEEL_SKILLS[0];
    let text = "§b" + manaPool.get(player, scan) + " §7| §f[" + skill.name + "]";
    if (heldType === SUSANO_SWORD) {
        const durability = getSusanoDurability(mainhand.getItem());
        if (durability !== undefined) text += " §7| " + formatHudValue("D", durability);
    } else if (heldType === SUSANO_TSUKUMO) {
        text += " §7| " + formatHudValue("T", getTsukumoReserve(player));
    }

    const echoSeconds = echoesOfRuin.remainingSeconds(playerId);
    if (echoSeconds !== undefined) text += " §7| " + formatHudValue("E", echoSeconds + "s");
    const chronosSeconds = chronosStasis.remainingSeconds(playerId);
    if (chronosSeconds !== undefined) text += " §7| " + formatHudValue("CS", chronosSeconds + "s");

    if (activeCasting.has(playerId)) text += " §7| §cLock";
    if (absoluteBoundary.isActive(playerId)) text += " §7| §fBnd";
    if (sneakTicks >= TELEPORT_CHARGE_TICKS) {
        text += " §7| §fTP+";
    } else if (sneakTicks > 0) {
        text += " §7| §fTP…";
    }

    publishHud(player, text + "§r");
}

const spellWheel = createSpellWheel({
    system,
    manaPool,
    activeCasting,
    playerActiveSkill,
    onSkillSelected: player => {
        hudState.delete(player.id);
        renderPlayerHud(player);
    }
});
const tempestRuntime = {
    activeCasting,
    combo: handleFeixiaoComboInput,
    holding: holdingFeixiaoGunblades,
    eligible: (player, target) => isValidCombatTarget(player, target) && !chronosStasis.isFrozenEntity(target.id),
    blocked: id => solarBeam.isActive(id) || spellWheel.isInteractionBlocked(id) || chronosStasis.isFrozenEntity(id),
    hit: applySkillMeleeHit
};
const waraxe = createWaraxe({ ...tempestRuntime, effects: createWaraxeEffects(MolangVariableMap) });
const irontalon = createIrontalon({ ...tempestRuntime, effects: createIrontalonEffects(MolangVariableMap) });
const tempestControls = createTempestControls(
    tempestRuntime,
    waraxe,
    irontalon,
    createPassingTempest({ ...tempestRuntime, effects: createPassingTempestEffects(MolangVariableMap) }),
    createHeavenBinds({ ...tempestRuntime, effects: createHeavenBindsEffects(MolangVariableMap) }, waraxe, irontalon)
);
const cancelTempestSkills = tempestControls.cancel;
const safeguard = createSafeguard({ system, EnchantmentTypes, ItemLockMode, ItemStack });
world.beforeEvents.entityHurt.subscribe(safeguard.beforeHurt);
world.afterEvents.entityHurt.subscribe(safeguard.afterHurt);

function syncSafeguard(player) {
    safeguard.update(player, system.currentTick, absoluteBoundary.isActive(player.id));
}
system.run(() => {
    for (const player of world.getAllPlayers()) {
        safeTeleport.trackDescent(player.id);
        recoverTempestCamera(player);
    }
    safeTeleport.cleanOrphans();
    cleanSolarCircleOrphans();
    explosion.cleanOrphans();
    // Native lock/keep-on-death descriptions use Minecraft's world-wide tag display.
    try {
        world.gameRules.showTags = false;
    } catch (e) {
        try {
            world.getDimension("overworld").runCommand("gamerule showtags false");
        } catch {}
    }
    echoesOfRuin.cleanOrphans();
    targetSelector.cleanOrphans();
    amaterasu.cleanOrphans();
    chronosStasis.cleanOrphans();
    cleanTsukumoOrphans();
    cleanFeixiaoOrphans();
    fireCharge.cleanOrphans();
});

// ========================================================
// FUNGSI EKSEKUSI TELEPORTASI (PEMERIKSAAN RUANG PENUH)
// ========================================================
function isTeleportReady(player) {
    const id = player.id;
    return (
        player.isSneaking &&
        (playerSneakTime.get(id) || 0) >= TELEPORT_CHARGE_TICKS &&
        !activeCasting.has(id) &&
        !spellWheel.isInteractionBlocked(id)
    );
}

function tryUseChargedTeleport(player) {
    if (!isTeleportReady(player)) return false;
    if (safeTeleport.start(player)) playerSneakTime.delete(player.id);
    return true;
}

system.beforeEvents.startup.subscribe(({ itemComponentRegistry }) => {
    itemComponentRegistry.registerCustomComponent("aethelgard:tempest_gale", {
        onUse: ({ source }) => tempestControls.use(source)
    });
    itemComponentRegistry.registerCustomComponent("aethelgard:astral_teleport", {
        onUse: ({ source }) => tryUseChargedTeleport(source)
    });
});

// Interacting directly with a mob can consume Use before the item callback.
world.beforeEvents.playerInteractWithEntity.subscribe(event => {
    const { itemStack, player, target } = event;
    if (itemStack?.typeId !== FEIXIAO_GUNBLADES || ("isFirstEvent" in event && event.isFirstEvent === false)) return;
    event.cancel = true;
    tempestControls.use(player, target);
});
world.beforeEvents.playerInteractWithBlock.subscribe(event => {
    if (event.itemStack?.typeId !== FEIXIAO_GUNBLADES || event.isFirstEvent === false) return;
    tempestControls.use(event.player);
});
world.afterEvents.playerSwingStart.subscribe(({ player, heldItemStack, swingSource }) => {
    if (heldItemStack?.typeId === FEIXIAO_GUNBLADES && ["Attack", "None", "Mine"].includes(swingSource)) {
        tempestControls.attack(player, system.currentTick);
    }
});
// Some builds expose this extra mining signal. Stable swing events also handle Mine.
world.afterEvents["playerStartBreakingBlock"]?.subscribe(({ player }) => {
    if (holdingFeixiaoGunblades(player)) tempestControls.attack(player, system.currentTick);
});
world.afterEvents.playerHotbarSelectedSlotChange.subscribe(({ player }) => {
    cancelTempestSkills(player.id);
    syncSafeguard(player);
});

function interceptSwordTeleport(event) {
    const { itemStack, player } = event;
    const isSusanoWeapon = itemStack?.typeId === SUSANO_SWORD || itemStack?.typeId === SUSANO_TSUKUMO;
    if (event.isFirstEvent === false || !isSusanoWeapon || !isTeleportReady(player)) return;
    event.cancel = true;
    system.run(() => {
        const heldId = isEntityValid(player)
            ? player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId
            : undefined;
        if (heldId === SUSANO_SWORD || heldId === SUSANO_TSUKUMO) {
            tryUseChargedTeleport(player);
        }
    });
}

world.beforeEvents.playerInteractWithBlock.subscribe(interceptSwordTeleport);
world.beforeEvents.playerInteractWithEntity.subscribe(interceptSwordTeleport);

// ========================================================
// EVENT LISTENER: PENGGUNAAN ITEM CATALYST
// ========================================================
world.afterEvents.itemUse.subscribe(event => {
    const { source, itemStack } = event;
    const playerId = source.id;

    if (itemStack.typeId !== CATALYST_ID) return;

    if (source.isSneaking) {
        if (activeCasting.has(playerId) || spellWheel.isInteractionBlocked(playerId)) return;
        if (tryUseChargedTeleport(source)) return;
        playerSneakTime.delete(playerId);
        spellWheel.open(source);
        return;
    }

    if (activeCasting.has(playerId) || solarBeam.isActive(playerId) || spellWheel.isInteractionBlocked(playerId))
        return;
    // Resolve the command-block mana grant even when the selected spell is a toggle.
    manaPool.get(source);
    const activeSkill = playerActiveSkill.get(playerId) || 0;

    // --------------------------------------------------------
    // [SKILL 0] FIRE CHARGE
    // --------------------------------------------------------
    if (activeSkill === 0) {
        fireCharge.cast(source);
    }

    // --------------------------------------------------------
    // [SKILL 1] MAGIC EXPLOSION
    // --------------------------------------------------------
    else if (activeSkill === 1) {
        explosion.start(source);
    }

    // --------------------------------------------------------
    // [SKILL 2] ABSOLUTE BOUNDARY
    // --------------------------------------------------------
    else if (activeSkill === 2) {
        absoluteBoundary.toggle(source);
    }

    // --------------------------------------------------------
    // [SKILL 3] SOLAR BEAM
    // --------------------------------------------------------
    else if (activeSkill === 3) {
        solarBeam.cast(source);
    }
    // --------------------------------------------------------
    // [SKILL 4] ECHOES OF RUIN
    // --------------------------------------------------------
    else if (activeSkill === 4) {
        echoesOfRuin.toggle(source);
    }
    // --------------------------------------------------------
    // [SKILL 5] AMATERASU
    // --------------------------------------------------------
    else if (activeSkill === 5) {
        const snapshot = amaterasu.capture(source);
        system.run(() => amaterasu.cast(source, snapshot));
    }
    // --------------------------------------------------------
    // [SKILL 6] CHRONOS STASIS
    // --------------------------------------------------------
    else if (activeSkill === 6) {
        system.run(() => chronosStasis.activateOrDetonate(source));
    }
    // --------------------------------------------------------
    // [SKILL 7] GRAVITATION PULL (marked targets only, no damage)
    // --------------------------------------------------------
    else if (activeSkill === 7) {
        system.run(() => gravitationPull.cast(source));
    }
});

// ========================================================
// PENCEGAHAN DROP ITEM ENTITY
// ========================================================
world.afterEvents.entitySpawn.subscribe(handleItemSpawn);

// ========================================================
// REGENERASI MANA GLOBAL, HUD, & SYSTEM TICK UTAMA
// ========================================================
function updateCombat() {
    updateSusanoCombos(targetSelector);
    updateTsukumo();
    updateFeixiaoCombos();
    tempestControls.update(system.currentTick);
}

system.runInterval(() => {
    globalTick++;
    const players = world.getAllPlayers();
    // Lights, combat and spells keep their original order and cadence.
    if (globalTick % 4 === 0) {
        try {
            updateSusanoLight(players);
        } catch {
            /* Retry unloaded light positions. */
        }
    }
    try {
        updateCombat();
    } catch {
        /* A disappearing target must not stop spell updates. */
    }
    try {
        for (const player of players) online.set(player.id, player);
        fireCharge.update(players, online);
        safeTeleport.update(online);
        explosion.update();
        targetSelector.update(players, online);
        echoesOfRuin.update(online);
        amaterasu.update(online);
        chronosStasis.update(online);
        gravitationPull.update(online);
        absoluteBoundary.pruneReleased(globalTick);
    } finally {
        online.clear();
    }
    for (const player of players) {
        try {
            const playerId = player.id;
            const dim = player.dimension;
            try {
                enforceCatalyst(player, inventoryScan);
            } catch {
                inventoryScan.valid = false;
            }

            const isInfActive = absoluteBoundary.updatePlayer(player, globalTick, inventoryScan);
            // Weapon cooldowns are independent of the catalyst's passive regeneration.
            const castingSpell = activeCasting.has(playerId) && !tempestControls.isActive(playerId);
            if (
                globalTick % 20 === 0 &&
                !isInfActive &&
                !chronosStasis.isActive(playerId) &&
                !castingSpell &&
                !solarBeam.isActive(playerId) &&
                manaPool.get(player, inventoryScan) < 1000
            ) {
                manaPool.regenerate(player, 3, inventoryScan);
            }

            let sneakTicks = playerSneakTime.get(playerId) || 0;
            enforceSusanoLock(player);
            enforceTsukumoLock(player);
            syncSafeguard(player);
            enforceSusanoArmorProtection(player, globalTick, inventoryScan);
            enforceTsukumoInventory(player, inventoryScan);
            const equipComp = player.getComponent("equippable");
            const mainhand = equipComp ? equipComp.getEquipmentSlot(EquipmentSlot.Mainhand) : null;
            const heldItem = mainhand?.hasItem() ? mainhand : undefined;
            updateSusanoGrip(player, heldItem);
            updateTsukumoGrip(player, heldItem, globalTick);
            updateFeixiaoGrip(player, heldItem);
            updateFeixiaoDash(
                player,
                heldItem,
                system.currentTick,
                activeCasting.has(playerId) || chronosStasis.isFrozenEntity(playerId)
            );
            const heldType = heldItem?.typeId;
            const canChargeTeleport =
                heldType === CATALYST_ID || heldType === SUSANO_SWORD || heldType === SUSANO_TSUKUMO;

            if (spellWheel.isOpen(playerId) && activeCasting.has(playerId)) {
                spellWheel.cancel(playerId, player);
            }

            if (
                player.isSneaking &&
                canChargeTeleport &&
                !activeCasting.has(playerId) &&
                !spellWheel.isOpen(playerId)
            ) {
                sneakTicks++;
                playerSneakTime.set(playerId, sneakTicks);

                if (sneakTicks < TELEPORT_CHARGE_TICKS) {
                    if (sneakTicks % 2 === 0) {
                        const radius = 3.5 * (1 - sneakTicks / TELEPORT_CHARGE_TICKS);
                        const pLoc = player.location;
                        for (let i = 0; i < 3; i++) {
                            const angle = Math.random() * TWO_PI;
                            const px = pLoc.x + Math.cos(angle) * radius;
                            const py = pLoc.y + 1.0 + (Math.random() - 0.5) * 2;
                            const pz = pLoc.z + Math.sin(angle) * radius;
                            spawnParticleSafe(dim, "minecraft:endrod", { x: px, y: py, z: pz });
                        }
                    }
                }

                if (sneakTicks >= TELEPORT_CHARGE_TICKS) {
                    if (sneakTicks === TELEPORT_CHARGE_TICKS) {
                        playSoundFor(player, "random.levelup", { pitch: 2 });
                    }
                    if (sneakTicks % 5 === 0) {
                        const pLoc = player.location;
                        spawnParticleSafe(dim, "minecraft:endrod", { x: pLoc.x, y: pLoc.y + 1, z: pLoc.z });
                    }
                }
            } else {
                sneakTicks = 0;
                playerSneakTime.delete(playerId);
            }

            renderPlayerHud(player, sneakTicks, mainhand, inventoryScan);
        } catch {}
    }
}, 1);

// ========================================================
// PEMBERSIHAN SAAT PEMAIN SPAWN / MATI
// ========================================================
world.afterEvents.playerSpawn.subscribe(event => {
    const player = event.player;
    cancelTempestSkills(player.id);
    hudState.delete(player.id);
    safeTeleport.trackDescent(player.id);
    recoverTempestCamera(player);
    spellWheel.cancel(player.id, player);

    safeTeleport.cancel(player.id);
    fireCharge.cancel(player.id);
    explosion.cancel(player.id);
    gravitationPull.cancel(player.id);
    const amaterasuRecovered = amaterasu.resetPlayer(player);
    const chronosRecovered = chronosStasis.resetPlayer(player);
    solarBeam.cancel(player.id);
    echoesOfRuin.clear(player.id);
    absoluteBoundary.clear(player.id, { clearBuffs: true });
    activeCasting.delete(player.id);
    playerSneakTime.delete(player.id);

    absoluteBoundary.clearEffects(player);
    safeguard.forget(player.id);
    syncSafeguard(player);
    try {
        player.removeEffect("speed");
    } catch {}
    if (!amaterasuRecovered && !chronosRecovered) {
        try {
            player.runCommand(`inputpermission set @s movement enabled`);
        } catch {}
    }

    if (!event.initialSpawn) {
        safeTeleport.clearSkyDescent(player);
        targetSelector.clearPlayer(player.id);
    }

    try {
        enforceCatalyst(player);
    } catch {
        /* The next update retries unavailable inventories. */
    }
});
// Companions and combat memory belong to the current player lifecycle.
world.afterEvents.playerLeave.subscribe(event => {
    const id = event.playerId;
    hudState.delete(id);
    safeTeleport.forgetDescent(id);
    safeguard.forget(id);
    cancelTempestSkills(id);
    spellWheel.cancel(id);

    safeTeleport.cancel(id);
    fireCharge.cancel(id);
    explosion.cancel(id);
    gravitationPull.cancel(id);
    gravitationPull.forgetEntity(id);
    solarBeam.cancel(id);
    echoesOfRuin.clear(id);
    absoluteBoundary.clear(id, { clearBuffs: false });
    absoluteBoundary.forgetEntity(id);
    amaterasu.cancel(id, true);
    chronosStasis.cancel(id, true);
    targetSelector.clearPlayer(id);
    manaPool.forget(id);
    activeCasting.delete(id);
    playerActiveSkill.delete(id);
    playerSneakTime.delete(id);
});
world.afterEvents.entityDie.subscribe(event => {
    gravitationPull.forgetEntity(event.deadEntity.id);
    absoluteBoundary.forgetEntity(event.deadEntity.id);
    if (event.deadEntity.typeId === "minecraft:player") {
        safeguard.forget(event.deadEntity.id);
        hudState.delete(event.deadEntity.id);
        playerSneakTime.delete(event.deadEntity.id);
        cancelTempestSkills(event.deadEntity.id);
        spellWheel.cancel(event.deadEntity.id, event.deadEntity);

        safeTeleport.cancel(event.deadEntity.id);
        fireCharge.cancel(event.deadEntity.id);
        explosion.cancel(event.deadEntity.id);
        gravitationPull.cancel(event.deadEntity.id);
        solarBeam.cancel(event.deadEntity.id);
        absoluteBoundary.clear(event.deadEntity.id, { clearBuffs: true });
        amaterasu.cancel(event.deadEntity.id, true);
        chronosStasis.cancel(event.deadEntity.id, true);
        echoesOfRuin.clear(event.deadEntity.id);
        targetSelector.clearPlayer(event.deadEntity.id);
    } else {
        echoesOfRuin.forgetEntity(event.deadEntity.id);
        amaterasu.forgetEntity(event.deadEntity.id);
        chronosStasis.forgetEntity(event.deadEntity.id);
        targetSelector.forgetEntity(event.deadEntity.id);
    }
});
world.afterEvents.playerDimensionChange.subscribe(event => {
    hudState.delete(event.player.id);
    targetSelector.clearPlayer(event.player.id);
    cancelTempestSkills(event.player.id);
    syncSafeguard(event.player);
    spellWheel.cancel(event.player.id, event.player);

    playerSneakTime.delete(event.player.id);
    safeTeleport.cancel(event.player.id);
    fireCharge.cancel(event.player.id);
    explosion.cancel(event.player.id);
    gravitationPull.cancel(event.player.id);
    gravitationPull.forgetEntity(event.player.id);
    absoluteBoundary.releaseCaptured(event.player.id);
    absoluteBoundary.forgetEntity(event.player.id);
    solarBeam.cancel(event.player.id);
    amaterasu.resetPlayer(event.player);
    chronosStasis.resetPlayer(event.player);
    echoesOfRuin.clear(event.player.id, "Dimension changed.", event.player);
});
