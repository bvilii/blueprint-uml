package chat.client;

import java.awt.EventQueue;

public class SocketReader implements Runnable {
    private final ChatScreen screen;

    public SocketReader(ChatScreen screen) {
        this.screen = screen;
    }

    @Override
    public void run() {
        String line = "hello";
        EventQueue.invokeLater(() -> screen.onMessage(line));
    }
}
