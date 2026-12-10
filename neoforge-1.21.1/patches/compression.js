'use strict'

const [readVarInt, writeVarInt, sizeOfVarInt] = require('protodef').types.varint
const zlib = require('zlib')
const Transform = require('readable-stream').Transform

module.exports.createCompressor = function (threshold) {
  return new Compressor(threshold)
}

module.exports.createDecompressor = function (threshold, hideErrors) {
  return new Decompressor(threshold, hideErrors)
}

class Compressor extends Transform {
  constructor (compressionThreshold = -1) {
    super()
    this.compressionThreshold = compressionThreshold
  }

  _transform (chunk, enc, cb) {
    if (chunk.length >= this.compressionThreshold) {
      try {
        const newChunk = zlib.deflateSync(chunk)
        const buf = Buffer.alloc(sizeOfVarInt(chunk.length) + newChunk.length)
        const offset = writeVarInt(chunk.length, buf, 0)
        newChunk.copy(buf, offset)
        this.push(buf)
        return cb()
      } catch (err) {
        return cb(err)
      }
    } else {
      const buf = Buffer.alloc(sizeOfVarInt(0) + chunk.length)
      const offset = writeVarInt(0, buf, 0)
      chunk.copy(buf, offset)
      this.push(buf)
      return cb()
    }
  }
}

class Decompressor extends Transform {
  constructor (compressionThreshold = -1, hideErrors = false) {
    super()
    this.compressionThreshold = compressionThreshold
    this.hideErrors = hideErrors
  }

  _transform (chunk, enc, cb) {
    try {
      // NeoForge 的 CompressionEncoder 对每个包独立 finish()+reset()：一帧只有一个
      // [DataLength][Data] 段。旧实现在帧内循环并二分找 zlib 边界，finishFlush:2 下
      // 前缀截在 deflate 块尾就能得到 targetLen，剩余的 zlib 校验尾被当成新段继续推，
      // 产生 4 字节乱码 chunk → 全程 Parse error。这里回到官方单段实现。
      const { size, value, error } = readVarInt(chunk, 0)
      if (error) return cb(error)
      if (value === 0) {
        // 未压缩：整段交给 deserializer
        this.push(chunk.slice(size))
      } else {
        // 压缩：整帧就是一个 zlib 流
        const newBuf = zlib.unzipSync(chunk.slice(size), { finishFlush: 2 })
        if (newBuf.length !== value && !this.hideErrors) {
          console.error('uncompressed length should be ' + value + ' but is ' + newBuf.length)
        }
        this.push(newBuf)
      }
      return cb()
    } catch (err) {
      if (!this.hideErrors) {
        console.error('decompressor error', err)
      }
      return cb()
    }
  }
}

