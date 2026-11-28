package chat.client;

import javax.swing.SwingUtilities;

public class ChatClient {
    private final ChatScreen screen = new ChatScreen();

    public static void main(String[] args) {
        new ChatClient().start();
    }

    void start() {
        SwingUtilities.invokeLater(() -> screen.show());
        Thread.startVirtualThread(new SocketReader(screen));
    }
}
