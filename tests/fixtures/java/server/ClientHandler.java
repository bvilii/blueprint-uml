package chat.server;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;

public class ClientHandler implements Runnable {
    private final ClientConnection connection;
    private final ClientRegistry registry;
    private final ExecutorService writers;
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private volatile String user;

    public ClientHandler(ClientConnection connection, ClientRegistry registry, ExecutorService writers) {
        this.connection = connection;
        this.registry = registry;
        this.writers = writers;
    }

    @Override
    public void run() {
        connection.startWriter(writers, this::disconnect);
        try {
            String line;
            while ((line = connection.readLine()) != null) {
                handleMessage(line);
            }
        } catch (IOException e) {
            // the connection is gone
        } finally {
            disconnect();
        }
    }

    void handleMessage(String line) {
        if (line.startsWith("LOGIN ")) {
            user = line.substring(6);
            registry.register(user, this);
        } else {
            ClientHandler other = registry.find(line);
            if (other != null) other.send(line);
        }
    }

    public void send(String message) {
        connection.send(message);
    }

    public void disconnect() {
        if (!closed.compareAndSet(false, true)) return;
        connection.close();
        if (user != null) registry.unregister(user);
    }
}
