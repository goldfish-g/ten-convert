// tenvideo: the converter's video transcoder in WebAssembly, for videos the browser's own
// codecs (WebCodecs) can't convert, and for Node. Decodes H.264 and HEVC with FFmpeg,
// scales with FFmpeg's scaler and encodes H.264 with x264. Packets are read and written
// in JavaScript (mediabunny), so only codec data passes through here.
//
// Timestamps are in microseconds, carried in doubles (exact up to 2^53).

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include <emscripten/emscripten.h>
#include <libavcodec/avcodec.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
#include <x264.h>

#define API EMSCRIPTEN_KEEPALIVE

// ---- Decoder ----

typedef struct
{
    AVCodecContext* context;
    AVPacket*       packet;
    AVFrame*        frame;
} Decoder;

API void tv_decoder_close(Decoder* decoder)
{
    if (decoder == NULL)
        return;

    avcodec_free_context(&decoder->context);
    av_packet_free(&decoder->packet);
    av_frame_free(&decoder->frame);
    free(decoder);
}

// Opens a decoder of H.264 (hevc 0) or HEVC (hevc 1) packets as MP4 and Matroska hold them,
// with the track's codec record (avcC or hvcC). NULL if it can't.
API Decoder* tv_decoder_open(int hevc, const uint8_t* record, int recordSize)
{
    const AVCodec* codec = avcodec_find_decoder(hevc ? AV_CODEC_ID_HEVC : AV_CODEC_ID_H264);
    if (codec == NULL)
        return NULL;

    Decoder* decoder = calloc(1, sizeof(Decoder));
    decoder->context = avcodec_alloc_context3(codec);
    decoder->packet = av_packet_alloc();
    decoder->frame = av_frame_alloc();
    if (recordSize > 0)
    {
        decoder->context->extradata = av_mallocz(recordSize + AV_INPUT_BUFFER_PADDING_SIZE);
        memcpy(decoder->context->extradata, record, recordSize);
        decoder->context->extradata_size = recordSize;
    }
    decoder->context->pkt_timebase = (AVRational){ 1, 1000000 };
    decoder->context->thread_count = 1;

    if (avcodec_open2(decoder->context, codec, NULL) < 0)
    {
        tv_decoder_close(decoder);
        return NULL;
    }
    return decoder;
}

// Sends a packet to decode, or the end of the stream when data is NULL. Take every frame
// with tv_decoder_receive before sending the next. 0, or a negative FFmpeg error (a damaged
// packet, which can be skipped).
API int tv_decoder_send(Decoder* decoder, const uint8_t* data, int size, double timestamp, double duration, int key)
{
    if (data == NULL)
        return avcodec_send_packet(decoder->context, NULL);

    av_packet_unref(decoder->packet);
    int error = av_new_packet(decoder->packet, size);
    if (error < 0)
        return error;

    memcpy(decoder->packet->data, data, size);
    decoder->packet->pts = (int64_t)timestamp;
    decoder->packet->dts = AV_NOPTS_VALUE;
    decoder->packet->duration = (int64_t)duration;
    if (key)
        decoder->packet->flags |= AV_PKT_FLAG_KEY;

    return avcodec_send_packet(decoder->context, decoder->packet);
}

// Takes the next decoded frame, in presentation order: 1 when there is one, 0 when the
// decoder needs more packets or has given every frame, or a negative FFmpeg error.
API int tv_decoder_receive(Decoder* decoder)
{
    int error = avcodec_receive_frame(decoder->context, decoder->frame);
    if (error == AVERROR(EAGAIN) || error == AVERROR_EOF)
        return 0;

    return (error < 0) ? error : 1;
}

// The frame tv_decoder_receive took: its size (cropped), timestamps and colours (values of
// ISO/IEC 23091-2, 2 = unspecified).
API int tv_frame_width(Decoder* decoder) { return decoder->frame->width; }
API int tv_frame_height(Decoder* decoder) { return decoder->frame->height; }
API double tv_frame_duration(Decoder* decoder) { return (double)decoder->frame->duration; }
API int tv_frame_primaries(Decoder* decoder) { return decoder->frame->color_primaries; }
API int tv_frame_transfer(Decoder* decoder) { return decoder->frame->color_trc; }
API int tv_frame_matrix(Decoder* decoder) { return decoder->frame->colorspace; }

API double tv_frame_timestamp(Decoder* decoder)
{
    int64_t timestamp = decoder->frame->best_effort_timestamp;
    if (timestamp == AV_NOPTS_VALUE)
        timestamp = decoder->frame->pts;

    return (timestamp == AV_NOPTS_VALUE) ? NAN : (double)timestamp;
}

// ---- Scaler ----

// Brings decoded frames to one size as 4:2:0 pictures of 8 bits in the limited range players
// expect, whatever the source has.
typedef struct
{
    struct SwsContext* context;
    int                fullRange;
} Scaler;

static int Scale(Scaler* scaler, const AVFrame* frame, int width, int height, uint8_t* const planes[], const int strides[])
{
    int fullRange = (frame->color_range == AVCOL_RANGE_JPEG || frame->format == AV_PIX_FMT_YUVJ420P);
    struct SwsContext* context = sws_getCachedContext(scaler->context, frame->width, frame->height, frame->format,
        width, height, AV_PIX_FMT_YUV420P, SWS_BICUBIC, NULL, NULL, NULL);
    if (context == NULL)
        return -1;

    if (context != scaler->context || fullRange != scaler->fullRange)
    {
        const int* coefficients = sws_getCoefficients(SWS_CS_DEFAULT);
        sws_setColorspaceDetails(context, coefficients, fullRange, coefficients, 0, 0, 1 << 16, 1 << 16);
        scaler->context = context;
        scaler->fullRange = fullRange;
    }
    sws_scale(context, (const uint8_t* const*)frame->data, frame->linesize, 0, frame->height, planes, strides);
    return 0;
}

// ---- Pictures ----

// Scaled pictures for an encoder outside, the browser's: Y, then U, then V, without gaps.
typedef struct
{
    Scaler   scaler;
    int      width;
    int      height;
    uint8_t* data;
} Picture;

API void tv_picture_close(Picture* picture)
{
    if (picture == NULL)
        return;

    sws_freeContext(picture->scaler.context);
    free(picture->data);
    free(picture);
}

// width and height are even. NULL if it can't.
API Picture* tv_picture_open(int width, int height)
{
    Picture* picture = calloc(1, sizeof(Picture));
    picture->width = width;
    picture->height = height;
    picture->data = malloc((size_t)width * height * 3 / 2);
    if (picture->data == NULL)
    {
        tv_picture_close(picture);
        return NULL;
    }
    return picture;
}

// Scales the decoder's frame. The picture (width * height * 3 / 2 bytes), which the next one
// replaces; NULL on an error.
API const uint8_t* tv_picture_scale(Picture* picture, Decoder* decoder)
{
    int chroma = picture->width / 2;
    uint8_t* u = picture->data + picture->width * picture->height;
    uint8_t* planes[4] = { picture->data, u, u + chroma * (picture->height / 2), NULL };
    int strides[4] = { picture->width, chroma, chroma, 0 };
    if (Scale(&picture->scaler, decoder->frame, picture->width, picture->height, planes, strides) < 0)
        return NULL;

    return picture->data;
}

// ---- Encoder ----

typedef struct
{
    x264_t*            x264;
    x264_picture_t     input;
    int                width;
    int                height;
    Scaler             scaler;

    uint8_t* record; // avcC
    int      recordSize;

    uint8_t* output; // The last packet: NAL units with 4-byte lengths, as MP4 holds them.
    int      outputCapacity;
    double   outputTimestamp;
    int      outputKey;
} Encoder;

API void tv_encoder_close(Encoder* encoder)
{
    if (encoder == NULL)
        return;

    if (encoder->x264 != NULL)
    {
        x264_encoder_close(encoder->x264);
        x264_picture_clean(&encoder->input);
    }
    sws_freeContext(encoder->scaler.context);
    free(encoder->record);
    free(encoder->output);
    free(encoder);
}

static void PutU16(uint8_t* bytes, int value)
{
    bytes[0] = (uint8_t)(value >> 8);
    bytes[1] = (uint8_t)value;
}

// The avcC record of the stream (ISO/IEC 14496-15 5.3.3.1), from its SPS and PPS.
static int MakeRecord(Encoder* encoder)
{
    x264_nal_t* nals;
    int count;
    if (x264_encoder_headers(encoder->x264, &nals, &count) < 0)
        return -1;

    const uint8_t* sps = NULL;
    const uint8_t* pps = NULL;
    int spsSize = 0;
    int ppsSize = 0;
    for (int i = 0; i < count; i++)
    {
        // Without Annex B, each payload starts with its 4-byte length.
        if (nals[i].i_type == NAL_SPS)
        {
            sps = nals[i].p_payload + 4;
            spsSize = nals[i].i_payload - 4;
        }
        else if (nals[i].i_type == NAL_PPS)
        {
            pps = nals[i].p_payload + 4;
            ppsSize = nals[i].i_payload - 4;
        }
    }
    if (sps == NULL || pps == NULL || spsSize < 4)
        return -1;

    uint8_t* record = malloc(11 + spsSize + ppsSize + 4);
    uint8_t* at = record;
    *at++ = 1;      // Version
    *at++ = sps[1]; // Profile
    *at++ = sps[2]; // Profile compatibility
    *at++ = sps[3]; // Level
    *at++ = 0xFF;   // 4-byte NAL unit lengths
    *at++ = 0xE1;   // One SPS
    PutU16(at, spsSize);
    memcpy(at + 2, sps, spsSize);
    at += 2 + spsSize;
    *at++ = 1; // One PPS
    PutU16(at, ppsSize);
    memcpy(at + 2, pps, ppsSize);
    at += 2 + ppsSize;
    if (sps[1] != 66 && sps[1] != 77 && sps[1] != 88)
    {
        // High profiles: 4:2:0, 8 bits, no SPS extensions.
        *at++ = 0xFC | 1;
        *at++ = 0xF8 | 0;
        *at++ = 0xF8 | 0;
        *at++ = 0;
    }
    encoder->record = record;
    encoder->recordSize = (int)(at - record);
    return 0;
}

// Opens an H.264 encoder (High profile, 4:2:0, 8 bits) of width x height (even) pictures.
// frameRate is the nominal rate, for rate control and the key frame interval (seconds);
// quality is x264's constant rate factor (lower is better), held under maxKbps.
// Colours as tv_frame_*. NULL if it can't.
API Encoder* tv_encoder_open(int width, int height, double frameRate, double quality, int maxKbps,
    double keyInterval, const char* preset, int primaries, int transfer, int matrix)
{
    x264_param_t param;
    if (x264_param_default_preset(&param, preset, NULL) < 0)
        return NULL;

    param.i_log_level = X264_LOG_ERROR;
    param.i_threads = 1;
    param.i_width = width;
    param.i_height = height;
    param.i_csp = X264_CSP_I420;
    param.i_fps_num = (uint32_t)lround(frameRate * 1000);
    param.i_fps_den = 1000;
    param.i_timebase_num = 1;
    param.i_timebase_den = 1000000;
    param.b_vfr_input = 1;
    param.i_keyint_max = (int)fmax(1, lround(frameRate * keyInterval));
    param.rc.i_rc_method = X264_RC_CRF;
    param.rc.f_rf_constant = (float)quality;
    param.rc.i_vbv_max_bitrate = maxKbps;
    param.rc.i_vbv_buffer_size = maxKbps * 2;
    param.b_annexb = 0;
    param.b_repeat_headers = 0;
    param.vui.i_colorprim = primaries;
    param.vui.i_transfer = transfer;
    param.vui.i_colmatrix = matrix;
    param.vui.b_fullrange = 0;
    if (x264_param_apply_profile(&param, "high") < 0)
        return NULL;

    Encoder* encoder = calloc(1, sizeof(Encoder));
    encoder->width = width;
    encoder->height = height;
    encoder->x264 = x264_encoder_open(&param);
    if (encoder->x264 == NULL)
    {
        free(encoder);
        return NULL;
    }
    if (x264_picture_alloc(&encoder->input, X264_CSP_I420, width, height) < 0 || MakeRecord(encoder) < 0)
    {
        tv_encoder_close(encoder);
        return NULL;
    }
    return encoder;
}

API const uint8_t* tv_encoder_record(Encoder* encoder) { return encoder->record; }
API int tv_encoder_record_size(Encoder* encoder) { return encoder->recordSize; }

// The packet tv_encoder_encode or tv_encoder_flush made.
API const uint8_t* tv_packet_data(Encoder* encoder) { return encoder->output; }
API double tv_packet_timestamp(Encoder* encoder) { return encoder->outputTimestamp; }
API int tv_packet_key(Encoder* encoder) { return encoder->outputKey; }

static int Encode(Encoder* encoder, x264_picture_t* input)
{
    x264_nal_t* nals;
    int count;
    x264_picture_t output;
    int size = x264_encoder_encode(encoder->x264, &nals, &count, input, &output);
    if (size <= 0)
        return size;

    // x264 puts the payloads of a picture's NAL units one after another.
    if (size > encoder->outputCapacity)
    {
        free(encoder->output);
        encoder->outputCapacity = size * 2;
        encoder->output = malloc(encoder->outputCapacity);
    }
    memcpy(encoder->output, nals[0].p_payload, size);
    encoder->outputTimestamp = (double)output.i_pts;
    encoder->outputKey = output.b_keyframe;
    return size;
}

// Scales the decoder's frame to the encoder's size and encodes it. The size of the packet
// it gives (tv_packet_*), packets coming in decode order; 0 when the encoder holds the
// picture to look ahead; or negative on an error.
API int tv_encoder_encode(Encoder* encoder, Decoder* decoder)
{
    if (Scale(&encoder->scaler, decoder->frame, encoder->width, encoder->height, encoder->input.img.plane, encoder->input.img.i_stride) < 0)
        return -1;

    encoder->input.i_pts = (int64_t)tv_frame_timestamp(decoder);
    encoder->input.i_type = X264_TYPE_AUTO;
    return Encode(encoder, &encoder->input);
}

// Encodes the pictures the encoder still holds, one packet a call: its size, or 0 once
// every picture is out.
API int tv_encoder_flush(Encoder* encoder)
{
    while (x264_encoder_delayed_frames(encoder->x264) > 0)
    {
        int size = Encode(encoder, NULL);
        if (size != 0)
            return size;
    }
    return 0;
}
