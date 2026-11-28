package chat.server;

import java.io.IOException;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;

public class SocketWriter implements Runnable {
    private final BlockingQueue<String> messageQueue = new LinkedBlockingQueue<>();
    private final PrintWriter out;
    private final Runnable onConnectionLost;

    public SocketWriter(OutputStream stream, Runnable onConnectionLost) {
        this.out = new PrintWriter(stream, true);
        this.onConnectionLost = onConnectionLost;
    }

    public void send(String message) {
        messageQueue.offer(message);
    }

    @Override
    public void run() {
        try {
            while (!Thread.currentThread().isInterrupted()) {
                String message = messageQueue.take();
                out.println(message);
                if (out.checkError()) throw new IOException("write failed");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException e) {
            onConnectionLost.run();
        }
    }
}
