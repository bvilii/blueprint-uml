import { describe, expect, it } from 'vitest';
import { javaRelations, normalizeLine, parseJava } from '../../src/java/parser';

const opts = { priv: true, meth: true, deps: true, rels: true };
const rels = (src: string[], o = opts) => javaRelations(parseJava(src, o), o).map(r => `${r.from} ${r.type} ${r.to}${r.toMult ? ' ' + r.toMult : ''}`).sort();

describe('Java import', () => {
  it('reads fields with initialisers, lambdas, generics, static and abstract members', () => {
    const [shape] = parseJava([`public abstract class Shape implements Drawable {
      private final List<Point> points = new ArrayList<>();
      private Runnable r = () -> { System.out.println("x;{"); };
      protected static final int MAX = 10;
      public abstract double area();
      public static <T extends Shape> T largest(Collection<T> all) { return null; }
    }`], opts);
    expect(shape).toMatchObject({ simple: 'Shape', kind: 'abstract', impl: ['Drawable'] });
    expect(shape.attrs).toEqual(['- points: List<Point>', '- r: Runnable', 'static # MAX: int']);
    expect(shape.methods).toEqual(['abstract + area(): double', 'static + largest(all: Collection<T>): T']);
  });

  it('reads enums, records, interfaces with default methods and nested types', () => {
    const types = parseJava([`enum Style { SOLID("s"), DASHED("d") { void x(){} }; private final String code; Style(String c){ code=c; } }
      record Point(int x, int y) implements Drawable { public void draw(Canvas c) {} }
      interface Drawable { void draw(Canvas c); default boolean visible() { return true; } }
      class Layer { private Shape[] shapes; static class Inner { int z; } }`], opts);
    expect(types.map(t => `${t.kind} ${t.simple}`)).toEqual(['enum Style', 'record Point', 'interface Drawable', 'class Layer', 'class Inner']);
    expect(types[0].attrs).toEqual(['SOLID', 'DASHED', '- code: String']);
    expect(types[1].attrs).toEqual(['- x: int', '- y: int']);
    expect(types[2].methods).toEqual(['+ draw(c: Canvas)', '+ visible(): boolean']);
  });

  it('draws an arrow when a class only uses another inside a method (ServerConnection → SocketReader)', () => {
    const r = rels([
      'package com.chat.net; public class ServerConnection { private Socket socket; public void open() { new SocketReader(socket.getInputStream(), m -> {}).start(); } }',
      'package com.chat.net; public class SocketReader extends Thread { private final MessageHandler handler; public void run() { handler.handle(Message.parse("x")); } }',
      'package com.chat.net; public interface MessageHandler { void handle(Message message); }',
      'package com.chat.net; public record Message(String sender, String text) { public static Message parse(String raw) { return new Message("a", "b"); } }',
      'package com.chat.app; public class ChatClient { public static void main(String[] a) { var c = new ServerConnection(); } }',
    ]);
    expect(r).toEqual([
      'ChatClient dep ServerConnection',
      'MessageHandler dep Message',
      'ServerConnection dep SocketReader',
      'SocketReader dep Message',
      'SocketReader directed MessageHandler',
    ]);
  });

  it('marks collections with * and Optional with 0..1, and follows extends/implements', () => {
    expect(rels([
      'class Base {} interface Port {} class A extends Base implements Port { private List<B> bs; private Optional<C> c; private Map<String, D> ds; }',
      'class B {} class C {} class D {}',
    ])).toEqual(['A directed B *', 'A directed C 0..1', 'A directed D *', 'A inherit Base', 'A realize Port']);
  });

  it('keeps the package of each file', () => {
    const t = parseJava(['package a.b; class X {}', 'class Y {}'], opts);
    expect(t.map(x => x.pkg)).toEqual(['a.b', '']);
  });

  it('turns Java-style member lines typed in the inspector into UML', () => {
    expect(normalizeLine('private String name', { kind: 'class' })).toEqual(['- name: String']);
    expect(normalizeLine('public List<Item> items(int max)', { kind: 'class' })).toEqual(['+ items(max: int): List<Item>']);
    expect(normalizeLine('- already: Uml', { kind: 'class' })).toEqual(['- already: Uml']);
    expect(normalizeLine('ACTIVE', { kind: 'enum' })).toEqual(['ACTIVE']);
  });
});
