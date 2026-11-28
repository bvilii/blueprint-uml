package chat.server;

import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class ServerController {
    private final ClientRegistry registry = new ClientRegistry();
    private final ExecutorService writers = Executors.newVirtualThreadPerTaskExecutor();
    private volatile boolean running;

    public void startServer(int port) throws Exception {
        ServerSocket serverSocket = new ServerSocket(port);
        running = true;
        Thread acceptThread = new Thread(() -> acceptClientLoop(serverSocket), "accept-loop");
        acceptThread.start();
    }

    private void acceptClientLoop(ServerSocket serverSocket) {
        while (running) {
            try {
                Socket socket = serverSocket.accept();
                ClientHandler handler = new ClientHandler(new ClientConnection(socket), registry, writers);
                Thread.ofVirtual().name("client-reader").start(handler);
            } catch (Exception e) {
                running = false;
            }
        }
    }
}
