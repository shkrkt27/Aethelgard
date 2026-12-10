import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export async function createHarness() {
    const particles = [], sounds = [], forms = [], commands = [];
    const entities = [], players = [], intervals = new Map(), scheduled = new Map();
    let nextId = 0, jobId = 0;
    const signal = () => {
        const listeners = [];
        return { subscribe: fn => listeners.push(fn), emit: event => listeners.forEach(fn => fn(event)) };
    };
    const events = () => new Proxy({}, {
        get: (target, key) => target[key] ??= signal()
    });
    const system = {
        currentTick: 0, beforeEvents: events(),
        run: fn => system.runTimeout(fn, 1),
        runTimeout(fn, delay = 1) {
            const id = ++jobId;
            scheduled.set(id, { fn, at: system.currentTick + delay });
            return id;
        },
        runInterval(fn, interval = 1) {
            const id = ++jobId;
            intervals.set(id, { fn, interval });
            return id;
        },
        clearRun(id) { scheduled.delete(id); intervals.delete(id); }
    };
    const dimensions = new Map();
    function dimension(id = "overworld") {
        if (dimensions.has(id)) return dimensions.get(id);
        const dim = {
            id, heightRange: { min: -64, max: 320 },
            getEntities(query = {}) {
                return entities.filter(e => e.isValid && e.dimension.id === id &&
                    (!query.type || e.typeId === query.type) &&
                    (!query.location || query.maxDistance === undefined ||
                        Math.hypot(e.location.x - query.location.x, e.location.y - query.location.y,
                            e.location.z - query.location.z) <= query.maxDistance));
            },
            spawnEntity(typeId, location) { return entity({ typeId, location, dim, health: 0 }); },
            spawnParticle(id, location) { particles.push({ id, location: { ...location } }); },
            playSound(id, location) { sounds.push({ id, location: { ...location } }); },
            runCommand(text) { commands.push(text); },
            getBlock() { return { typeId: "minecraft:air", isAir: true, isSolid: false }; }
        };
        dimensions.set(id, dim);
        return dim;
    }
    const world = {
        beforeEvents: events(), afterEvents: events(), gameRules: {},
        getAllPlayers: () => players,
        getDimension: dimension,
        getDynamicPropertyIds: () => []
    };
    class ItemStack {
        constructor(typeId, amount = 1) { this.typeId = typeId; this.amount = amount; }
        getComponent() { return undefined; }
    }
    function entity({
        typeId = "minecraft:zombie", location = { x: 0, y: 0, z: 0 },
        dim = dimension(), health = 20, mode = "Survival", catalyst = false, family = []
    } = {}) {
        const inventory = {
            size: 9, slots: catalyst ? [new ItemStack("arcane:spell_catalyst")] : [],
            getItem(slot) { return this.slots[slot]; },
            setItem(slot, item) { this.slots[slot] = item; }
        };
        const tags = new Set(), properties = new Map(), effects = new Map();
        const healthComponent = { currentValue: health };
        const e = {
            id: String(++nextId), typeId, location: { ...location }, dimension: dim,
            isValid: true, isOnGround: true, mode, velocity: { x: 0, y: 0, z: 0 },
            impulses: [], teleports: [], damages: [], messages: [], selectedSlotIndex: 0,
            onScreenDisplay: { setActionBar(text) { e.hud = text; } },
            getGameMode: () => e.mode,
            getComponent(id) {
                id = id.replace("minecraft:", "");
                if (id === "health") return healthComponent;
                if (id === "inventory") return { container: inventory };
                if (id === "type_family") return { hasTypeFamily: value => family.includes(value) };
                if (id === "equippable") return {
                    getEquipment: slot => slot === "Mainhand" ? inventory.slots[0] : undefined,
                    getEquipmentSlot: slot => slot === "Mainhand" && inventory.slots[0] ? {
                        ...inventory.slots[0], hasItem: () => true
                    } : { hasItem: () => false }
                };
            },
            getVelocity: () => ({ ...e.velocity }),
            applyImpulse(impulse) {
                if (!Object.values(impulse).every(Number.isFinite)) throw new Error("Invalid impulse");
                e.impulses.push({ ...impulse });
                for (const axis of ["x", "y", "z"]) e.velocity[axis] += impulse[axis];
            },
            teleport(location) { e.teleports.push({ ...location }); e.location = { ...location }; },
            applyDamage(amount) { e.damages.push(amount); healthComponent.currentValue -= amount; },
            remove() { e.isValid = false; },
            setProperty: (key, value) => properties.set(key, value),
            getProperty: key => properties.get(key),
            setDynamicProperty: (key, value) => properties.set(key, value),
            getDynamicProperty: key => properties.get(key),
            hasTag: tag => tags.has(tag), addTag: tag => tags.add(tag),
            getTags: () => [...tags],
            getHeadLocation: () => ({ ...e.location, y: e.location.y + 1.6 }),
            getRotation: () => ({ x: 0, y: 0 }),
            getViewDirection: () => ({ x: 0, y: 0, z: 1 }),
            sendMessage(text) { e.messages.push(text); },
            runCommand(text) { commands.push(text); },
            playAnimation() {},
            addEffect: (id, duration, options) => effects.set(id, { duration, ...options }),
            getEffect: id => effects.get(id), removeEffect: id => effects.delete(id),
            inventory, health: healthComponent
        };
        entities.push(e);
        if (typeId === "minecraft:player") players.push(e);
        return e;
    }
    class ActionFormData {
        constructor() { this.buttons = []; }
        title(text) { this.titleText = text; return this; }
        body(text) { this.bodyText = text; return this; }
        button(text, icon) { this.buttons.push({ text, icon }); return this; }
        show(player) {
            forms.push(this);
            this.player = player;
            return new Promise(resolve => { this.respond = resolve; });
        }
    }
    const api = {
        world, system, ItemStack,
        EquipmentSlot: { Mainhand: "Mainhand", Offhand: "Offhand", Head: "Head", Chest: "Chest", Legs: "Legs", Feet: "Feet" },
        ItemLockMode: { slot: "slot" }, EnchantmentTypes: {},
        EntityDamageCause: { magic: "magic", entityAttack: "entityAttack" },
        MolangVariableMap: class { setFloat() {} setVector3() {} setColorRGBA() {} }
    };
    const uiApi = { ActionFormData, FormCancelationReason: { UserBusy: "UserBusy" }, uiManager: { closeAllForms() {} } };
    const context = vm.createContext({ console });
    const cache = new Map();
    function native(name, exports) {
        const module = new vm.SyntheticModule(Object.keys(exports), function () {
            for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
        }, { context, identifier: name });
        cache.set(name, module);
    }
    native("@minecraft/server", api);
    native("@minecraft/server-ui", uiApi);
    // Linking is done once from the root, allowing the existing cyclic imports.
    async function moduleFor(id) {
        if (cache.has(id)) return cache.get(id);
        const module = new vm.SourceTextModule(await readFile(id, "utf8"), { context, identifier: id });
        cache.set(id, module);
        return module;
    }
    async function load(relative) {
        const entry = await moduleFor(path.join(root, "Aethelgard BP/scripts", relative));
        if (entry.status === "unlinked") {
            await entry.link((specifier, referencing) => moduleFor(specifier.startsWith("@") ? specifier :
                path.resolve(path.dirname(referencing.identifier), specifier)));
        }
        if (entry.status === "linked") await entry.evaluate();
        return entry.namespace;
    }
    async function step() {
        system.currentTick++;
        for (const [id, job] of [...scheduled]) {
            if (job.at <= system.currentTick) { scheduled.delete(id); job.fn(); }
        }
        for (const job of [...intervals.values()]) {
            if (system.currentTick % job.interval === 0) job.fn();
        }
        await Promise.resolve();
    }
    return { world, system, entity, dimension, entities, players, particles, sounds, forms, commands, load, step };
}

export async function pullFixture() {
    const h = await createHarness();
    const { createTargetSelector } = await h.load("core/target_selector.js");
    const { createGravitationPull, GRAVITATION_CONFIG, calculatePullImpulse } = await h.load("skills/gravitation_pull.js");
    const { createManaPool } = await h.load("core/mana.js");
    const caster = h.entity({ typeId: "minecraft:player", catalyst: true });
    const selector = createTargetSelector({ world: h.world, isHelperEntity: e => e.typeId.startsWith("aethelgard:") });
    const mana = createManaPool(new Map()), activeCasting = new Set(), frozen = new Set();
    const pull = createGravitationPull({
        manaPool: mana, activeCasting, targetSelector: selector,
        spawnParticleSafe: (dim, id, location) => dim.spawnParticle(id, location),
        playLoudSound: (player, id, location) => player.dimension.playSound(id, location),
        isFrozenEntity: id => frozen.has(id)
    });
    function mark(target, owner = caster) {
        h.world.afterEvents.entityHurt.emit({ hurtEntity: target, damage: 1,
            damageSource: { damagingEntity: owner, cause: "entityAttack" } });
    }
    function tick(drag = 0.91, collision = () => false) {
        selector.update(h.players);
        pull.update(h.players);
        for (const target of h.entities) {
            if (target === caster || target.typeId.startsWith("aethelgard:")) continue;
            const next = { ...target.location };
            for (const axis of ["x", "y", "z"]) next[axis] += target.velocity[axis] * drag;
            if (collision(next, target)) target.velocity = { x: 0, y: 0, z: 0 };
            else target.location = next;
            for (const axis of ["x", "y", "z"]) target.velocity[axis] *= drag;
        }
    }
    return { ...h, caster, selector, mana, activeCasting, frozen, pull, config: GRAVITATION_CONFIG, calculatePullImpulse, mark, tick };
}
