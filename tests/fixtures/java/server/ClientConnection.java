package chat.server;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;

public class ClientConnection {
    private final Socket socket;
    private final BufferedReader in;
    private SocketWriter writer;
    private Future<?> writerTask;

    public ClientConnection(Socket socket) throws IOException {
        this.socket = socket;
        this.in = new BufferedReader(new InputStreamReader(socket.getInputStream()));
    }

    public void startWriter(ExecutorService executor, Runnable onConnectionLost) {
        try {
            writer = new SocketWriter(socket.getOutputStream(), onConnectionLost);
        } catch (IOException e) {
            onConnectionLost.run();
            return;
        }
        writerTask = executor.submit(writer);
    }

    public String readLine() throws IOException {
        return in.readLine();
    }

    public void send(String message) {
        writer.send(message);
    }

    public void close() {
        if (writerTask != null) writerTask.cancel(true);
        try { socket.close(); } catch (IOException ignored) { }
    }
}
