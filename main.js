import { world, system, BlockPermutation } from "@minecraft/server";

// ===== Настройки =====
const TICK_INTERVAL = 20;        // проверка раз в секунду
const STEPS_PER_DAY = 1200;      // 24000 тиков дня / 20 = 1200 шагов
const DAYS_PER_SEASON = 15;      // сезон = 15 игровых дней
const SEASON_LENGTH_STEPS = STEPS_PER_DAY * DAYS_PER_SEASON;

// Жажда
const THIRST_MAX = 20;
const THIRST_STEP = 30;          // +1 жажды раз в 30 секунд → полная за ~10 минут
const THIRST_WATER_BOTTLE = 10;  // сколько снимает бутылка воды
const THIRST_IN_WATER = 3;       // стоя в воде, жажда падает быстрее

// Холод
const COLD_MAX = 20;
const HEAT_BLOCKS = ["minecraft:fire", "minecraft:soul_fire",
  "minecraft:campfire", "minecraft:soul_campfire",
  "minecraft:torch", "minecraft:soul_torch", "minecraft:lava"];

// Культуры, которые замирают зимой: имя блока → имя состояния роста
const CROP_STATES = {
  "minecraft:wheat": "growth",
  "minecraft:carrots": "growth",
  "minecraft:potatoes": "growth",
  "minecraft:beetroots": "growth",
  "minecraft:melon_stem": "growth",
  "minecraft:pumpkin_stem": "growth",
  "minecraft:torchflower_crop": "growth",
  "minecraft:pitcher_crop": "growth",
  "minecraft:sweet_berry_bush": "age"
};
const CROP_SCAN_INTERVAL = 100;  // проверка грядок раз в 100 тиков (5 сек)
const CROP_SCAN_RADIUS = 12;     // радиус сканирования вокруг игрока

const SEASONS = [
  { key: "spring", label: "весна", name: "§aВесна", weather: "clear", weatherChance: 0.05,
    start: "§a▶ Наступила весна! Ручьи журчат, посевы ожили." },
  { key: "summer", label: "лето", name: "§eЛето", weather: "clear", weatherChance: 0.02,
    start: "§e▶ Наступило лето! Солнце палит нещадно." },
  { key: "autumn", label: "осень", name: "§6Осень", weather: "rain", weatherChance: 0.30,
    start: "§6▶ Наступила осень! Льёт как из ведра. Успей собрать урожай — зимой посевы замирают!" },
  { key: "winter", label: "зима", name: "§bЗима", weather: "rain", weatherChance: 0.25,
    start: "§b▶ Наступила зима! Снег ложится на плечи. Культуры не растут до весны." }
];

// ===== Полоска из символов =====
function bar(value, max, full, empty) {
  const filled = Math.round((value / max) * 10);
  return full.repeat(filled) + empty.repeat(10 - filled);
}

function getSeasonIndex() {
  return world.getDynamicProperty("seasons:index") ?? 0;
}

function isColdSeason() {
  return SEASONS[getSeasonIndex()].key === "winter";
}

function isFreezing(player) {
  try {
    if (player.isInRain || player.isInWaterOrRain) return true;
  } catch {}
  try {
    const feet = player.dimension.getBlock(player.location);
    if (feet && (feet.typeId.includes("snow") || feet.typeId.includes("powder_snow"))) return true;
    const ground = player.dimension.getBlock({
      x: Math.floor(player.location.x),
      y: Math.floor(player.location.y) - 1,
      z: Math.floor(player.location.z)
    });
    if (ground && (ground.typeId === "minecraft:snow" || ground.typeId === "minecraft:snow_layer")) return true;
  } catch {}
  return false;
}

function nearHeat(player) {
  try {
    const px = Math.floor(player.location.x);
    const py = Math.floor(player.location.y);
    const pz = Math.floor(player.location.z);
    for (let dx = -2; dx <= 2; dx++)
      for (let dz = -2; dz <= 2; dz++)
        for (let dy = -1; dy <= 2; dy++) {
          const b = player.dimension.getBlock({ x: px + dx, y: py + dy, z: pz + dz });
          if (b && HEAT_BLOCKS.includes(b.typeId)) return true;
        }
  } catch {}
  return false;
}

// ===== Замирание культур зимой =====
function freezeCropsAround(player) {
  try {
    const dim = player.dimension;
    const px = Math.floor(player.location.x);
    const py = Math.floor(player.location.y);
    const pz = Math.floor(player.location.z);
    for (let dx = -CROP_SCAN_RADIUS; dx <= CROP_SCAN_RADIUS; dx++)
      for (let dz = -CROP_SCAN_RADIUS; dz <= CROP_SCAN_RADIUS; dz++)
        for (let dy = -3; dy <= 3; dy++) {
          const b = dim.getBlock({ x: px + dx, y: py + dy, z: pz + dz });
          if (!b) continue;
          const stateName = CROP_STATES[b.typeId];
          if (!stateName) continue;
          const perm = b.permutation;
          if (perm.getState(stateName) > 0) {
            b.setPermutation(perm.withState(stateName, 0));
          }
        }
  } catch {}
}

// ===== Обновление полосок игрока =====
function updateBars(player) {
  // --- Жажда ---
  let thirst = player.getDynamicProperty("seasons:thirst") ?? 0;

  let inWater = false;
  try { inWater = player.isInWater; } catch {}
  if (inWater) {
    thirst = Math.max(0, thirst - THIRST_IN_WATER);
  } else if (thirst < THIRST_MAX) {
    let counter = (player.getDynamicProperty("seasons:thirstTick") ?? 0) + 1;
    if (counter >= THIRST_STEP) { counter = 0; thirst++; }
    player.setDynamicProperty("seasons:thirstTick", counter);
  }

  if (thirst >= THIRST_MAX) {
    try { player.addEffect("weakness", 60, { amplifier: 0, showParticles: false }); } catch {}
    try { player.addEffect("hunger", 60, { amplifier: 0, showParticles: false }); } catch {}
  }
  player.setDynamicProperty("seasons:thirst", thirst);

  // --- Холод ---
  let cold = player.getDynamicProperty("seasons:cold") ?? 0;
  if (isColdSeason()) {
    if (isFreezing(player)) {
      cold = Math.min(COLD_MAX, cold + 1);
    } else if (nearHeat(player)) {
      cold = Math.max(0, cold - 2);
    } else {
      cold = Math.max(0, cold - 1); // в помещении медленно отогревается
    }
    if (cold >= COLD_MAX) {
      try { player.applyDamage(2, { cause: "freezing" }); } catch {}
      try { player.addEffect("slowness", 40, { amplifier: 1, showParticles: false }); } catch {}
    }
  } else {
    cold = Math.max(0, cold - 2); // не зима — отогреваемся быстро
  }
  player.setDynamicProperty("seasons:cold", cold);

  // --- Вывод в action bar ---
  let line = `§eЖажда ${bar(thirst, THIRST_MAX, "▮", "▯")}`;
  if (isColdSeason()) {
    line += `  §bХолод ${bar(cold, COLD_MAX, "▮", "▯")}`;
  }
  if (thirst >= THIRST_MAX) line += " §c(пить!)";
  if (isColdSeason() && cold >= COLD_MAX) line += " §c(замерзаешь!)";
  try { player.onScreenDisplay.setActionBar(line); } catch {}
}

// ===== Питьё из бутылки воды =====
world.afterEvents.itemUse.subscribe((ev) => {
  if (ev.itemStack.typeId !== "minecraft:potion") return;
  const player = ev.source;
  if (player?.typeId !== "minecraft:player") return;
  const thirst = Math.max(0, (player.getDynamicProperty("seasons:thirst") ?? 0) - THIRST_WATER_BOTTLE);
  player.setDynamicProperty("seasons:thirst", thirst);
  player.onScreenDisplay.setActionBar(`§9Вы напились воды. Жажда снята!`);
});

// ===== Сезоны =====
function applyWeather(idx) {
  try {
    world.getDimension("overworld").runCommand(`weather ${SEASONS[idx].weather}`);
  } catch {}
}

function announceSeason(idx) {
  world.sendMessage(`${SEASONS[idx].start} §r§7(до смены — ${DAYS_PER_SEASON} игр. дн.)`);
}

function switchSeason(idx) {
  world.setDynamicProperty("seasons:index", idx);
  world.setDynamicProperty("seasons:steps", 0);
  for (const p of world.getAllPlayers()) p.setDynamicProperty("seasons:cold", 0);
  announceSeason(idx);
  applyWeather(idx);
}

function sprinkleSnow(player) {
  try {
    const dim = player.dimension;
    const px = Math.floor(player.location.x);
    const py = Math.floor(player.location.y);
    const pz = Math.floor(player.location.z);
    for (let i = 0; i < 3; i++) {
      const x = px + Math.floor(Math.random() * 9) - 4;
      const z = pz + Math.floor(Math.random() * 9) - 4;
      const air = dim.getBlock({ x, y: py, z });
      const ground = dim.getBlock({ x, y: py - 1, z });
      if (!air || !ground) continue;
      if (air.typeId !== "minecraft:air") continue;
      if (ground.typeId !== "minecraft:grass_block" && ground.typeId !== "minecraft:dirt") continue;
      air.setPermutation(BlockPermutation.resolve("minecraft:snow_layer"));
    }
  } catch {}
}

// ===== Команды =====
system.afterEvents.scriptEventReceive.subscribe((ev) => {
  if (ev.id !== "mymod:season") return;
  const arg = (ev.message ?? "").trim().toLowerCase();
  const isPlayer = ev.sourceEntity?.typeId === "minecraft:player";
  const reply = (text) => isPlayer ? ev.sourceEntity.sendMessage(text) : world.sendMessage(text);

  if (arg === "" || arg === "next" || arg === "далее") {
    const idx = (getSeasonIndex() + 1) % SEASONS.length;
    switchSeason(idx);
    reply(`Сезон сменён: ${SEASONS[idx].name}§r`);
  } else if (arg === "info") {
    const idx = getSeasonIndex();
    const stepsLeft = SEASON_LENGTH_STEPS - (world.getDynamicProperty("seasons:steps") ?? 0);
    const daysLeft = (stepsLeft * TICK_INTERVAL / 24000).toFixed(1);
    reply(`Сейчас: ${SEASONS[idx].name}§r. До смены сезона: ${daysLeft} игр. дн.`);
    reply("Команды: /scriptevent mymod:season весна|лето|осень|зима|next");
  } else {
    const idx = SEASONS.findIndex((s) => s.label === arg);
    if (idx >= 0) {
      switchSeason(idx);
      reply(`Установлен сезон: ${SEASONS[idx].name}§r`);
    } else {
      reply(`Не знаю сезон «${arg}». Доступны: весна, лето, осень, зима.`);
    }
  }
});

// ===== Основной цикл =====
world.afterEvents.worldLoad.subscribe(() => {
  applyWeather(getSeasonIndex());
  world.sendMessage(`§7Сейчас за окном: ${SEASONS[getSeasonIndex()].name}`);

  let cropTimer = 0;

  system.runInterval(() => {
    let idx = getSeasonIndex();
    let steps = (world.getDynamicProperty("seasons:steps") ?? 0) + 1;
    world.setDynamicProperty("seasons:steps", steps);

    if (Math.random() < SEASONS[idx].weatherChance) applyWeather(idx);

    for (const player of world.getAllPlayers()) {
      if (SEASONS[idx].key === "winter") {
        sprinkleSnow(player);
        if (Math.random() < 0.3) {
          try { player.addEffect("slowness", 40, { amplifier: 0, showParticles: false }); } catch {}
        }
      }
      updateBars(player);
    }

    // замирание культур зимой — проверка раз в 5 секунд
    if (SEASONS[idx].key === "winter") {
      cropTimer += TICK_INTERVAL;
      if (cropTimer >= CROP_SCAN_INTERVAL) {
        cropTimer = 0;
        for (const player of world.getAllPlayers()) freezeCropsAround(player);
      }
    }

    if (steps >= SEASON_LENGTH_STEPS) {
      switchSeason((idx + 1) % SEASONS.length);
    }
  }, TICK_INTERVAL);
});
