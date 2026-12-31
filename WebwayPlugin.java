package ufc.webway;

import com.google.gson.*;
import net.milkbowl.vault.economy.Economy;
import net.milkbowl.vault.economy.EconomyResponse;
import net.milkbowl.vault.economy.EconomyResponse.ResponseType;
import org.bukkit.Bukkit;
import org.bukkit.OfflinePlayer;
import org.bukkit.command.*;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.player.*;
import org.bukkit.plugin.ServicePriority;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.*;
import java.lang.reflect.Proxy;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

// Minecraft can only spend money already reserved for this server, so
// purchases work the same online and offline and can't be spent twice.
public final class WebwayPlugin extends JavaPlugin implements Listener {
    private YamlConfiguration data;
    private File file;
    private ScheduledExecutorService worker;
    private final Set<String> online = ConcurrentHashMap.newKeySet();
    private final Set<String> leaving = ConcurrentHashMap.newKeySet();

    @Override public void onEnable() {
        saveDefaultConfig();
        if (getServer().getPluginManager().getPlugin("Vault") == null) {
            getLogger().severe("Vault is required.");
            getServer().getPluginManager().disablePlugin(this);
            return;
        }
        file = new File(getDataFolder(), "data.yml");
        data = new YamlConfiguration();
        try {
            if (file.exists()) data.load(file);
        } catch (Exception e) {
            // Never continue with an empty queue: that would lose purchases.
            throw new IllegalStateException("data.yml is unreadable", e);
        }
        Economy economy = (Economy) Proxy.newProxyInstance(getClass().getClassLoader(),
                new Class<?>[]{Economy.class}, (proxy, method, args) -> economy(proxy, method.getName(), args));
        getServer().getServicesManager().register(Economy.class, economy, this, ServicePriority.Highest);
        getServer().getPluginManager().registerEvents(this, this);
        for (Player p : Bukkit.getOnlinePlayers()) online.add(p.getUniqueId().toString());
        worker = Executors.newSingleThreadScheduledExecutor();
        worker.scheduleWithFixedDelay(this::sync, 1, 10, TimeUnit.SECONDS);
    }

    @Override public void onDisable() {
        if (worker != null) worker.shutdownNow();
    }

    @EventHandler public void join(PlayerJoinEvent e) {
        String id = e.getPlayer().getUniqueId().toString();
        online.add(id);
        leaving.remove(id);
    }

    @EventHandler public void quit(PlayerQuitEvent e) {
        String id = e.getPlayer().getUniqueId().toString();
        online.remove(id);
        leaving.add(id);
    }

    private synchronized long reserve(String id) { return data.getLong("reserve." + id, 0); }

    private synchronized List<Map<?, ?>> queue() { return data.getMapList("queue"); }

    private synchronized void save() throws IOException {
        Path tmp = file.toPath().resolveSibling("data.tmp");
        Files.write(tmp, data.saveToString().getBytes(StandardCharsets.UTF_8));
        Files.move(tmp, file.toPath(), StandardCopyOption.REPLACE_EXISTING);
    }

    // Written to disk before the shop is told the purchase worked.
    private synchronized EconomyResponse change(String id, double amount, boolean spend) {
        long have = reserve(id);
        String problem = null;
        if (amount < 0 || amount != Math.floor(amount)) problem = "Whole amounts only";
        else if (!data.getBoolean("linked." + id)) problem = "Account not linked: use /webway link";
        else if (spend && amount > have) problem = "Not enough reserved money";
        else if (!spend && amount > 1000) problem = "Limit is 1000 per reward";
        if (problem != null || amount == 0)
            return new EconomyResponse(0, have, problem == null ? ResponseType.SUCCESS : ResponseType.FAILURE, problem);
        List<Map<?, ?>> before = queue();
        List<Map<?, ?>> next = new ArrayList<>(before);
        Map<String, Object> item = new HashMap<>();
        item.put("id", UUID.randomUUID().toString());
        item.put("uuid", id);
        item.put("amount", spend ? -(long) amount : (long) amount);
        next.add(item);
        long left = spend ? have - (long) amount : have; // earnings wait for Webway
        data.set("queue", next);
        data.set("reserve." + id, left);
        try {
            save();
        } catch (IOException e) {
            data.set("queue", before);
            data.set("reserve." + id, have);
            return new EconomyResponse(0, have, ResponseType.FAILURE, "Could not save");
        }
        return new EconomyResponse(amount, left, ResponseType.SUCCESS, null);
    }

    private Object economy(Object proxy, String name, Object[] args) {
        switch (name) {
            case "equals": return proxy == args[0];
            case "hashCode": return System.identityHashCode(proxy);
            case "toString": case "getName": return "UFC Webway";
            case "isEnabled": return isEnabled();
            case "hasBankSupport": return false;
            case "fractionalDigits": return 0;
            case "currencyNameSingular": case "currencyNamePlural": return "Cash";
            case "format": return (long) (double) (Double) args[0] + " Cash";
            case "getBanks": return new ArrayList<String>();
            default:
        }
        if (name.contains("Bank") || name.startsWith("bank"))
            return new EconomyResponse(0, 0, ResponseType.NOT_IMPLEMENTED, "No banks");
        @SuppressWarnings("deprecation")
        OfflinePlayer player = args[0] instanceof OfflinePlayer
                ? (OfflinePlayer) args[0] : Bukkit.getOfflinePlayer((String) args[0]);
        String id = player.getUniqueId().toString();
        double last = args[args.length - 1] instanceof Double ? (Double) args[args.length - 1] : 0;
        switch (name) {
            case "getBalance": return (double) reserve(id);
            case "has": return reserve(id) >= last;
            case "hasAccount": case "createPlayerAccount":
                synchronized (this) { return data.getBoolean("linked." + id); }
            case "withdrawPlayer": return change(id, last, true);
            case "depositPlayer": return change(id, last, false);
            default: throw new UnsupportedOperationException(name);
        }
    }

    private static final class Reply {
        final int status;
        final JsonObject body;
        Reply(int status, JsonObject body) { this.status = status; this.body = body; }
    }

    private Reply post(String action, String uuid, String id, Long amount) throws IOException {
        JsonObject json = new JsonObject();
        json.addProperty("uuid", uuid);
        if (id != null) json.addProperty("id", id);
        if (amount != null) json.addProperty("amount", amount);
        HttpURLConnection c = (HttpURLConnection)
                new URL(getConfig().getString("url") + "/server/" + action).openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(5000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Authorization", "Bearer " + getConfig().getString("token"));
        try (OutputStream out = c.getOutputStream()) {
            out.write(json.toString().getBytes(StandardCharsets.UTF_8));
        }
        int status = c.getResponseCode();
        try (InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
             Reader reader = new InputStreamReader(in, StandardCharsets.UTF_8)) {
            return new Reply(status, new JsonParser().parse(reader).getAsJsonObject());
        }
    }

    // Local reserve = what Webway holds, minus spends it hasn't heard about yet.
    private synchronized void apply(String uuid, Reply r) throws IOException {
        if (r.status == 200) {
            long left = r.body.get("reserved").getAsLong();
            for (Map<?, ?> item : queue()) {
                long amount = ((Number) item.get("amount")).longValue();
                if (uuid.equals(item.get("uuid")) && amount < 0) left += amount;
            }
            data.set("linked." + uuid, true);
            data.set("reserve." + uuid, Math.max(0, left));
        } else if (r.status == 404) {
            data.set("linked." + uuid, false);
            data.set("reserve." + uuid, 0);
        }
        save();
    }

    private void sync() {
        try {
            for (Map<?, ?> item : queue()) {
                String uuid = (String) item.get("uuid");
                Reply r = post("transaction", uuid, (String) item.get("id"), ((Number) item.get("amount")).longValue());
                boolean rejected = r.status == 400 || r.status == 404 || r.status == 409;
                if (r.status != 200 && !rejected) return; // keep it and retry later
                synchronized (this) {
                    List<Map<?, ?>> rest = new ArrayList<>(queue());
                    rest.removeIf(q -> item.get("id").equals(q.get("id")));
                    data.set("queue", rest);
                    if (rejected) {
                        getLogger().warning("Rejected, needs admin review: " + item + " " + r.body);
                        List<Map<?, ?>> bad = new ArrayList<>(data.getMapList("rejected"));
                        bad.add(item);
                        data.set("rejected", bad);
                    }
                    if (r.status == 200) apply(uuid, r);
                    else save();
                }
            }
            for (String uuid : online) {
                Reply r = post("balance", uuid, null, null);
                if (r.status == 200 && r.body.get("reserved").getAsLong() < 300
                        && r.body.get("balance").getAsLong() > 0)
                    r = post("reserve", uuid, UUID.randomUUID().toString(), null);
                apply(uuid, r);
            }
            // Return unused money so it can be spent on WhatsApp.
            for (String uuid : leaving) {
                post("balance", uuid, null, null); // fails here if Webway is offline
                synchronized (this) {
                    if (queue().stream().anyMatch(q -> uuid.equals(q.get("uuid")))) continue;
                    data.set("reserve." + uuid, 0);
                    save();
                }
                post("release", uuid, UUID.randomUUID().toString(), null);
                leaving.remove(uuid);
            }
        } catch (Exception e) {
            getLogger().fine("Webway unavailable: " + e.getMessage());
        }
    }

    @Override public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (!(sender instanceof Player)) return true;
        Player player = (Player) sender;
        String uuid = player.getUniqueId().toString();
        if (args.length == 1 && args[0].equalsIgnoreCase("link")) {
            worker.execute(() -> {
                String message;
                try {
                    Reply r = post("code", uuid, null, null);
                    message = r.status == 200
                            ? "On WhatsApp send: -link " + r.body.get("code").getAsString()
                            : "Webway refused the request.";
                } catch (Exception e) {
                    message = "Webway is offline. Try again later.";
                }
                String result = message;
                Bukkit.getScheduler().runTask(this, () -> player.sendMessage(result));
            });
        } else player.sendMessage("Minecraft money: " + reserve(uuid) + " Cash. To link: /webway link");
        return true;
    }
}
