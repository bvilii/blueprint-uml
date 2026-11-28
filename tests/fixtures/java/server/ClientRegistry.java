package chat.server;

import java.util.concurrent.ConcurrentHashMap;

public class ClientRegistry {
    private final ConcurrentHashMap<String, ClientHandler> clients = new ConcurrentHashMap<>();

    public void register(String user, ClientHandler handler) {
        clients.put(user, handler);
    }

    public void unregister(String user) {
        clients.remove(user);
    }

    public ClientHandler find(String line) {
        return clients.get(line.split(" ")[0]);
    }
}
